import { DomainError } from "../../domain/errors/domain-error.js";
import { ERROR_CODES } from "../../domain/errors/error-codes.js";
import type { AdministrativeSessionPort } from "../../domain/ports/persona-v2.port.js";
import type {
  AdditionalAccountBinding,
  GestaoAuthenticationPort,
  GestaoClientAccountsView,
  GestaoLogoutResult,
  GestaoResolvedAccount,
  GestaoSessionView,
  GestaoUserSession,
  GestaoUserSessionPort,
  GestaoWebLogoutView,
} from "../../domain/ports/gestao-web.port.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import type { CryptoPort } from "../../domain/ports/crypto.port.js";

const HUMAN_TTL_MS = 15 * 60 * 1000;
const REMOTE_UNCONFIRMED = "Saída local concluída, revogação remota não confirmada.";

export class GestaoWebSessions {
  private readonly extraAccounts = new Map<string, AdditionalAccountBinding[]>();
  private readonly userLocks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly crypto: CryptoPort,
    private readonly now: () => Date,
    private readonly hub: GestaoAuthenticationPort,
    private readonly userSessions: GestaoUserSessionPort,
    private readonly clientSessions: AdministrativeSessionPort,
  ) {}

  async loginGestao(
    email: string,
    password: string,
  ): Promise<{ sessionId: string; expiresAt: Date; admin: boolean; userId: string }> {
    const tokens = await this.safeLogin("gestao", email, password);
    const identity = await this.hub.profile("gestao", tokens.accessToken);
    if (identity.kind !== "gestao" || !identity.active) {
      await this.hub.logout("gestao", tokens.refreshToken);
      throw this.denied();
    }
    const expiresAt = new Date(this.now().getTime() + HUMAN_TTL_MS);
    const sessionId = this.userSessions.create({
      userId: identity.userId,
      hubOrigin: this.hub.hubOrigin,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      refreshVersion: 0,
      admin: identity.admin,
      expiresAt,
      generation: 0,
    });
    return { sessionId, expiresAt, admin: identity.admin, userId: identity.userId };
  }

  async readAsOwner<T>(sessionId: string, read: (access: string) => Promise<T>): Promise<T> {
    const user = await this.requireUser(sessionId);
    const result = await read(user.accessToken);
    const current = await this.requireUser(sessionId);
    if (
      current.userId !== user.userId ||
      current.admin !== user.admin ||
      current.generation !== user.generation
    ) {
      throw this.denied();
    }
    return result;
  }

  async readGestao(sessionId: string): Promise<GestaoSessionView> {
    const session = await this.requireUser(sessionId);
    return {
      profile: "gestao",
      userId: session.userId,
      active: true,
      admin: session.admin,
      expiresAt: session.expiresAt,
    };
  }

  async reauthenticateOwner(
    sessionId: string,
    email: string,
    password: string,
  ): Promise<{
    userId: string;
    expiresAt: Date;
    assertCurrent: () => void;
  }> {
    const user = await this.requireUser(sessionId);
    const fresh = await this.safeLogin("gestao", email, password);
    let closed: boolean;
    try {
      const profile = await this.hub.profile("gestao", fresh.accessToken);
      if (
        profile.kind !== "gestao" ||
        !profile.active ||
        profile.userId !== user.userId ||
        profile.admin !== user.admin
      )
        throw this.denied();
    } finally {
      // The temporary reauthentication must never replace the browser session.
      closed = (await this.hub.logout("gestao", fresh.refreshToken)) === "revoked";
    }
    if (!closed) throw this.denied();
    const assertCurrent = () => {
      const current = this.userSessions.find(sessionId, this.now());
      if (
        current?.userId !== user.userId ||
        current.hubOrigin !== user.hubOrigin ||
        current.admin !== user.admin ||
        current.generation !== user.generation
      )
        throw this.denied();
    };
    assertCurrent();
    return { userId: user.userId, expiresAt: user.expiresAt, assertCurrent };
  }

  async logoutGestao(sessionId: string): Promise<GestaoWebLogoutView> {
    const session = this.userSessions.find(sessionId, this.now());
    this.userSessions.remove(sessionId);
    if (!session?.refreshToken) {
      return { local: true, remote: "skipped" };
    }
    const remote = await this.hub.logout("gestao", session.refreshToken);
    return remote === "unconfirmed"
      ? { local: true, remote, message: REMOTE_UNCONFIRMED }
      : { local: true, remote };
  }

  async authenticateAdditional(
    ownerSessionId: string,
    email: string,
    password: string,
  ): Promise<GestaoClientAccountsView> {
    const owner = await this.requireClient(ownerSessionId);
    const tokens = await this.safeLogin("client", email, password);
    const identity = await this.hub.profile("client", tokens.accessToken).catch(async (error) => {
      await this.revokeClientRefresh(tokens.refreshToken);
      throw error;
    });
    if (this.clientSessions.find(ownerSessionId, this.now())?.owner.id !== owner.owner.id) {
      await this.revokeClientRefresh(tokens.refreshToken);
      throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
    }
    if (identity.kind !== "client" || !identity.active) {
      await this.revokeClientRefresh(tokens.refreshToken);
      throw this.denied();
    }
    if (identity.clientId === owner.owner.hubClientId) {
      await this.revokeClientRefresh(tokens.refreshToken);
      return this.listAdditional(ownerSessionId);
    }
    const key = this.crypto.sha256Hex(ownerSessionId);
    const current = this.extraAccounts.get(key) ?? [];
    const existing = current.find((item) => item.clientId === identity.clientId);
    // Store synchronously before revoking the old refresh. Another account
    // may finish login or the owner may log out during the remote call.
    const binding: AdditionalAccountBinding = {
      accountRef: existing?.accountRef ?? this.crypto.randomToken(32),
      clientId: identity.clientId,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      refreshVersion: existing ? existing.refreshVersion + 1 : 0,
      active: true,
    };
    this.extraAccounts.set(key, [
      ...current.filter((item) => item.clientId !== identity.clientId),
      binding,
    ]);
    if (existing && existing.refreshToken !== tokens.refreshToken)
      await this.revokeClientRefresh(existing.refreshToken);
    return this.listAdditional(ownerSessionId);
  }

  async listAdditional(ownerSessionId: string): Promise<GestaoClientAccountsView> {
    const owner = await this.requireClient(ownerSessionId);
    const key = this.crypto.sha256Hex(ownerSessionId);
    const contas = (this.extraAccounts.get(key) ?? []).map((item) => ({
      accountRef: item.accountRef,
      clientId: item.clientId,
      active: item.active,
    }));
    return { ownerClientId: owner.owner.hubClientId, contas };
  }

  async resolveAccount(
    ownerSessionId: string,
    accountRef: string,
  ): Promise<GestaoResolvedAccount | null> {
    const owner = await this.requireClient(ownerSessionId);
    if (accountRef === owner.owner.hubClientId) {
      return {
        accountRef,
        clientId: owner.owner.hubClientId,
        active: true,
        accessToken: owner.accessToken,
      };
    }
    const key = this.crypto.sha256Hex(ownerSessionId);
    const match = (this.extraAccounts.get(key) ?? []).find(
      (item) => item.accountRef === accountRef,
    );
    if (!match) {
      return null;
    }
    return {
      accountRef: match.accountRef,
      clientId: match.clientId,
      active: match.active,
      accessToken: match.accessToken,
    };
  }

  async forgetClientBindings(
    ownerSessionId: string,
  ): Promise<"revoked" | "unconfirmed" | "skipped"> {
    if (this.clientSessions.find(ownerSessionId, this.now())) {
      return "skipped";
    }
    const key = this.crypto.sha256Hex(ownerSessionId);
    const bindings = this.extraAccounts.get(key) ?? [];
    this.extraAccounts.delete(key);
    if (bindings.length === 0) return "skipped";
    let remote: "revoked" | "unconfirmed" = "revoked";
    for (const binding of bindings) {
      const result = await this.revokeClientRefresh(binding.refreshToken);
      if (result !== "revoked") remote = "unconfirmed";
    }
    return remote;
  }

  async renewGestao(sessionId: string): Promise<GestaoSessionView> {
    return this.serialize(this.userLocks, sessionId, async () => {
      const current = await this.requireUser(sessionId, false);
      const generation = current.generation;
      const version = current.refreshVersion;
      const result = await this.hub.refresh("gestao", current.refreshToken);
      const still = this.userSessions.find(sessionId, this.now());
      if (still?.generation !== generation) {
        if (result.outcome === "rotated") {
          await this.hub.logout("gestao", result.tokens.refreshToken);
        }
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
      }
      if (result.outcome !== "rotated") {
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Renovação remota incompleta.");
      }
      const identity = await this.hub.profile("gestao", result.tokens.accessToken);
      if (identity.kind !== "gestao" || !identity.active || identity.userId !== still.userId) {
        await this.hub.logout("gestao", result.tokens.refreshToken);
        this.userSessions.remove(sessionId);
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Identidade administrativa revogada.");
      }
      const next: GestaoUserSession = {
        ...still,
        accessToken: result.tokens.accessToken,
        refreshToken: result.tokens.refreshToken,
        refreshVersion: version + 1,
        admin: identity.admin,
        generation: still.generation + 1,
      };
      if (!this.userSessions.replace(sessionId, next, this.now())) {
        await this.hub.logout("gestao", result.tokens.refreshToken);
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
      }
      return {
        profile: "gestao" as const,
        userId: next.userId,
        active: true,
        admin: next.admin,
        expiresAt: next.expiresAt,
      };
    });
  }

  private async requireUser(sessionId: string, revalidate = true): Promise<GestaoUserSession> {
    const session = this.userSessions.find(sessionId, this.now());
    if (!session) {
      throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
    }
    if (session.hubOrigin !== this.hub.hubOrigin) {
      throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
    }
    if (!revalidate) return session;
    try {
      const identity = await this.hub.profile("gestao", session.accessToken);
      if (this.userSessions.find(sessionId, this.now())?.generation !== session.generation)
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa alterada.");
      if (identity.kind !== "gestao" || !identity.active || identity.userId !== session.userId) {
        this.userSessions.remove(sessionId);
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Identidade administrativa revogada.");
      }
      const next = { ...session, admin: identity.admin };
      if (!this.userSessions.replace(sessionId, next, this.now()))
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
      return next;
    } catch (error) {
      if (!this.isExpiredRemote(error)) throw error;
      return this.renewGestao(sessionId).then(() => {
        const renewed = this.userSessions.find(sessionId, this.now());
        if (!renewed) {
          throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
        }
        return renewed;
      });
    }
  }

  private async requireClient(
    sessionId: string,
  ): Promise<NonNullable<ReturnType<AdministrativeSessionPort["find"]>>> {
    const session = this.clientSessions.find(sessionId, this.now());
    if (!session) {
      await this.forgetClientBindings(sessionId);
      throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
    }
    return session;
  }

  private async revokeClientRefresh(refreshToken: string): Promise<GestaoLogoutResult> {
    try {
      return await this.hub.logout("client", refreshToken);
    } catch {
      return "unconfirmed";
    }
  }

  private async safeLogin(
    profile: "client" | "gestao",
    email: string,
    password: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    try {
      return await this.hub.login(profile, email, password);
    } catch (error) {
      if (error instanceof PersonaV2Error) throw error;
      if (error instanceof DomainError && error.code === ERROR_CODES.RATE_LIMITED) throw error;
      if (error instanceof DomainError && error.code === ERROR_CODES.PLUG_SERVER_ERROR) throw error;
      throw this.denied();
    }
  }

  private denied(): PersonaV2Error {
    return new PersonaV2Error("AUTHORIZATION_DENIED", "Não foi possível entrar.");
  }

  private isExpiredRemote(error: unknown): boolean {
    return (
      error instanceof DomainError &&
      (error.code === ERROR_CODES.USER_AUTH_EXPIRED || error.code === ERROR_CODES.UNAUTHENTICATED)
    );
  }

  private serialize<T>(
    locks: Map<string, Promise<unknown>>,
    sessionId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const key = this.crypto.sha256Hex(sessionId);
    const previous = locks.get(key) ?? Promise.resolve();
    const next = previous.then(work, work);
    locks.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }
}
