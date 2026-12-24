import { describe, expect, it } from "vitest";
import { GestaoWebSessions } from "../../../src/application/persona-v2/gestao-web-sessions.js";
import type {
  GestaoAuthenticationPort,
  GestaoHubProfile,
  GestaoHubTokens,
  GestaoIdentity,
  GestaoLogoutResult,
  GestaoRefreshResult,
} from "../../../src/domain/ports/gestao-web.port.js";
import { MemoryAdministrativeSessions } from "../../../src/infrastructure/persistence/persona-v2/admin-sessions.js";
import { MemoryGestaoSessions } from "../../../src/infrastructure/persistence/persona-v2/gestao-sessions.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { DomainError } from "../../../src/domain/errors/domain-error.js";
import { PersonaV2Error } from "../../../src/domain/persona-v2/model.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function fakeHub(input?: {
  users?: Record<string, { password: string; identity: GestaoIdentity; tokens: GestaoHubTokens }>;
  clients?: Record<string, { password: string; identity: GestaoIdentity; tokens: GestaoHubTokens }>;
  refresh?: (profile: GestaoHubProfile, token: string) => Promise<GestaoRefreshResult>;
  logout?: (profile: GestaoHubProfile, token: string) => Promise<GestaoLogoutResult>;
}): GestaoAuthenticationPort & { logouts: string[] } {
  const logouts: string[] = [];
  const users = input?.users ?? {
    "owner@example.com": {
      password: "secret",
      identity: { kind: "gestao", userId: "user-1", active: true, admin: true },
      tokens: { accessToken: "user-access-1", refreshToken: "user-refresh-1" },
    },
  };
  const clients = input?.clients ?? {
    "owner@example.com": {
      password: "secret",
      identity: { kind: "client", clientId: "client-owner", active: true },
      tokens: { accessToken: "client-access-1", refreshToken: "client-refresh-1" },
    },
    "filial@example.com": {
      password: "secret",
      identity: { kind: "client", clientId: "client-filial", active: true },
      tokens: { accessToken: "filial-access-1", refreshToken: "filial-refresh-1" },
    },
  };
  return {
    hubOrigin: "https://hub.example",
    logouts,
    async login(profile, email, password) {
      const row = profile === "gestao" ? users[email] : clients[email];
      if (row?.password !== password) {
        throw new DomainError({
          code: "UNAUTHENTICATED",
          message: "private-account-exists",
          hint: "private",
          source: "plug_server_http",
          stage: `${profile}.login`,
        });
      }
      return row.tokens;
    },
    async refresh(profile, token) {
      if (input?.refresh) return input.refresh(profile, token);
      return {
        outcome: "rotated",
        tokens: { accessToken: `${token}-access`, refreshToken: `${token}-next` },
      };
    },
    async logout(profile, token) {
      logouts.push(`${profile}:${token}`);
      return input?.logout ? input.logout(profile, token) : "revoked";
    },
    async profile(profile, accessToken) {
      const rows = Object.values(profile === "gestao" ? users : clients);
      const match = rows.find((row) => row.tokens.accessToken === accessToken);
      if (!match) {
        throw new DomainError({
          code: "USER_AUTH_EXPIRED",
          message: "expired",
          hint: "hint",
          source: "plug_server_http",
          stage: `${profile}.me`,
        });
      }
      return match.identity;
    },
  };
}

function sessions(hub = fakeHub()) {
  const clientSessions = new MemoryAdministrativeSessions(crypto);
  const userSessions = new MemoryGestaoSessions(crypto);
  const gestao = new GestaoWebSessions(crypto, () => new Date(), hub, userSessions, clientSessions);
  return { gestao, clientSessions, userSessions, hub };
}

describe("GestaoWebSessions", () => {
  it("não prossegue sem logout confirmado do refresh temporário, inclusive se o perfil falhar", async () => {
    const hub = fakeHub({ logout: async () => "unconfirmed" });
    const { gestao } = sessions(hub);
    const { sessionId } = await gestao.loginGestao("owner@example.com", "secret");
    hub.login = async () => ({ accessToken: "user-access-1", refreshToken: "fresh" });
    await expect(
      gestao.reauthenticateOwner(sessionId, "owner@example.com", "secret"),
    ).rejects.toThrow();
    hub.login = async () => ({ accessToken: "unknown", refreshToken: "other" });
    await expect(
      gestao.reauthenticateOwner(sessionId, "owner@example.com", "secret"),
    ).rejects.toThrow();
    expect(hub.logouts).toEqual(["gestao:fresh", "gestao:other"]);
  });

  it("não inicia login temporário se o perfil original terminar de validar após logout", async () => {
    const { gestao, hub } = sessions();
    const { sessionId } = await gestao.loginGestao("owner@example.com", "secret");
    const gate = deferred<GestaoIdentity>();
    hub.profile = () => gate.promise;
    let attempts = 0;
    hub.login = async () => {
      attempts++;
      return { accessToken: "a", refreshToken: "r" };
    };
    const pending = gestao.reauthenticateOwner(sessionId, "owner@example.com", "secret");
    await gestao.logoutGestao(sessionId);
    gate.resolve({ kind: "gestao", userId: "user-1", active: true, admin: true });
    await expect(pending).rejects.toMatchObject({ code: "ADMIN_SESSION_EXPIRED" });
    expect(attempts).toBe(0);
  });

  it("exige o mesmo proprietário, encerra o refresh temporário e detecta saída durante a rotação", async () => {
    const owner = { kind: "gestao" as const, userId: "user-1", active: true, admin: false };
    const hub = fakeHub({
      users: {
        "owner@example.com": {
          password: "secret",
          identity: owner,
          tokens: { accessToken: "a", refreshToken: "r" },
        },
        "other@example.com": {
          password: "secret",
          identity: { ...owner, userId: "other" },
          tokens: { accessToken: "b", refreshToken: "s" },
        },
        "fresh@example.com": {
          password: "secret",
          identity: owner,
          tokens: { accessToken: "c", refreshToken: "t" },
        },
      },
    });
    const { gestao } = sessions(hub);
    const { sessionId } = await gestao.loginGestao("owner@example.com", "secret");
    await expect(
      gestao.reauthenticateOwner(sessionId, "owner@example.com", "bad"),
    ).rejects.toThrow();
    await expect(
      gestao.reauthenticateOwner(sessionId, "other@example.com", "secret"),
    ).rejects.toThrow();
    const actor = await gestao.reauthenticateOwner(sessionId, "fresh@example.com", "secret");
    expect(hub.logouts).toEqual(["gestao:s", "gestao:t"]);
    actor.assertCurrent();
    await gestao.logoutGestao(sessionId);
    expect(actor.assertCurrent).toThrow();
    expect(hub.logouts).toEqual(["gestao:s", "gestao:t", "gestao:r"]);
  });

  it("entra como User sem persona e projeta só o papel atual", async () => {
    const { gestao } = sessions();
    const login = await gestao.loginGestao("owner@example.com", "secret");
    const view = await gestao.readGestao(login.sessionId);
    expect(view).toMatchObject({ profile: "gestao", userId: "user-1", admin: true, active: true });
    expect(JSON.stringify(view)).not.toContain("secret");
    expect(JSON.stringify(view)).not.toContain("user-access");
  });

  it("não revela existência de outro titular na falha de login", async () => {
    const { gestao } = sessions();
    await expect(gestao.loginGestao("missing@example.com", "secret")).rejects.toBeInstanceOf(
      PersonaV2Error,
    );
    try {
      await gestao.loginGestao("missing@example.com", "secret");
    } catch (error) {
      expect(error).toMatchObject({
        code: "AUTHORIZATION_DENIED",
        message: "Não foi possível entrar.",
      });
      expect(JSON.stringify(error)).not.toContain("private-account");
    }
  });

  it("descarta o login adicional que termina depois da saída do responsável", async () => {
    const hub = fakeHub();
    const started = deferred<void>();
    const gate = deferred<GestaoIdentity>();
    hub.profile = async () => {
      started.resolve();
      return gate.promise;
    };
    const { gestao, clientSessions } = sessions(hub);
    const id = clientSessions.create({
      owner: { id: "owner", hubOrigin: hub.hubOrigin, hubClientId: "client-owner" },
      accessToken: "owner",
      expiresAt: new Date(Date.now() + 60000),
    });
    const pending = gestao.authenticateAdditional(id, "filial@example.com", "secret");
    await started.promise;
    clientSessions.remove(id);
    await gestao.forgetClientBindings(id);
    gate.resolve({ kind: "client", clientId: "client-filial", active: true });
    await expect(pending).rejects.toMatchObject({ code: "ADMIN_SESSION_EXPIRED" });
    expect(hub.logouts).toEqual(["client:filial-refresh-1"]);
    expect(await gestao.forgetClientBindings(id)).toBe("skipped");
  });
  it("autentica conta adicional sem trocar o responsável", async () => {
    const { gestao, clientSessions } = sessions();
    const ownerSession = clientSessions.create({
      owner: { id: "owner", hubOrigin: "https://hub.example", hubClientId: "client-owner" },
      accessToken: "owner-access",
      refreshToken: "owner-refresh",
      expiresAt: new Date(Date.now() + 60_000),
    });
    const listed = await gestao.authenticateAdditional(
      ownerSession,
      "filial@example.com",
      "secret",
    );
    expect(listed.ownerClientId).toBe("client-owner");
    expect(listed.contas).toEqual([
      expect.objectContaining({ clientId: "client-filial", active: true }),
    ]);
    expect(listed.contas[0]?.accountRef).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(clientSessions.find(ownerSession, new Date())?.owner.hubClientId).toBe("client-owner");
  });

  it("encerra localmente se o hub falhar e usa o refresh correto", async () => {
    const hub = fakeHub({
      logout: async () => "unconfirmed",
    });
    const { gestao } = sessions(hub);
    const login = await gestao.loginGestao("owner@example.com", "secret");
    const result = await gestao.logoutGestao(login.sessionId);
    expect(result).toEqual({
      local: true,
      remote: "unconfirmed",
      message: "Saída local concluída, revogação remota não confirmada.",
    });
    expect(hub.logouts).toEqual(["gestao:user-refresh-1"]);
    await expect(gestao.readGestao(login.sessionId)).rejects.toMatchObject({
      code: "ADMIN_SESSION_EXPIRED",
    });
  });

  it("descarta refresh tardio e não ressuscita a sessão na corrida com logout", async () => {
    const gate = deferred<GestaoRefreshResult>();
    const started = deferred<void>();
    const hub = fakeHub({
      refresh: async () => {
        started.resolve();
        return gate.promise;
      },
    });
    const { gestao } = sessions(hub);
    const login = await gestao.loginGestao("owner@example.com", "secret");
    const renewal = gestao.renewGestao(login.sessionId);
    await started.promise;
    await gestao.logoutGestao(login.sessionId);
    gate.resolve({
      outcome: "rotated",
      tokens: { accessToken: "late-access", refreshToken: "late-refresh" },
    });
    await expect(renewal).rejects.toMatchObject({ code: "ADMIN_SESSION_EXPIRED" });
    expect(hub.logouts).toContain("gestao:late-refresh");
    await expect(gestao.readGestao(login.sessionId)).rejects.toMatchObject({
      code: "ADMIN_SESSION_EXPIRED",
    });
  });

  it("trata 204 sem refresh como renovação incompleta", async () => {
    const hub = fakeHub({
      refresh: async () => ({ outcome: "incomplete" }),
    });
    const { gestao } = sessions(hub);
    const login = await gestao.loginGestao("owner@example.com", "secret");
    await expect(gestao.renewGestao(login.sessionId)).rejects.toMatchObject({
      code: "ADMIN_SESSION_EXPIRED",
    });
  });

  it("revoga o refresh da conta adicional no logout, na reautenticação e na expiração", async () => {
    const clients = {
      "owner@example.com": {
        password: "secret",
        identity: { kind: "client" as const, clientId: "client-owner", active: true },
        tokens: { accessToken: "client-access-1", refreshToken: "client-refresh-1" },
      },
      "filial@example.com": {
        password: "secret",
        identity: { kind: "client" as const, clientId: "client-filial", active: true },
        tokens: { accessToken: "filial-access-1", refreshToken: "filial-refresh-1" },
      },
    };
    const hub = fakeHub({ clients });
    const now = new Date("2026-12-22T12:00:00Z");
    const clientSessions = new MemoryAdministrativeSessions(crypto);
    const userSessions = new MemoryGestaoSessions(crypto);
    const gestao = new GestaoWebSessions(crypto, () => now, hub, userSessions, clientSessions);
    const ownerSession = clientSessions.create({
      owner: { id: "owner", hubOrigin: "https://hub.example", hubClientId: "client-owner" },
      accessToken: "owner-access",
      refreshToken: "owner-refresh",
      expiresAt: new Date(now.getTime() + 60_000),
    });
    await gestao.authenticateAdditional(ownerSession, "filial@example.com", "secret");
    clients["filial@example.com"].tokens = {
      accessToken: "filial-access-2",
      refreshToken: "filial-refresh-2",
    };
    const reauth = await gestao.authenticateAdditional(
      ownerSession,
      "filial@example.com",
      "secret",
    );
    expect(reauth.contas).toHaveLength(1);
    expect(hub.logouts).toContain("client:filial-refresh-1");
    clientSessions.remove(ownerSession);
    await expect(gestao.forgetClientBindings(ownerSession)).resolves.toBe("revoked");
    expect(hub.logouts).toContain("client:filial-refresh-2");
  });

  it("revoga o refresh adicional ao expirar a sessão do responsável", async () => {
    const hub = fakeHub();
    let now = new Date("2026-12-22T12:00:00Z");
    const clientSessions = new MemoryAdministrativeSessions(crypto);
    const gestao = new GestaoWebSessions(
      crypto,
      () => now,
      hub,
      new MemoryGestaoSessions(crypto),
      clientSessions,
    );
    const ownerSession = clientSessions.create({
      owner: { id: "owner", hubOrigin: "https://hub.example", hubClientId: "client-owner" },
      accessToken: "owner-access",
      refreshToken: "owner-refresh",
      expiresAt: new Date(now.getTime() + 1_000),
    });
    await gestao.authenticateAdditional(ownerSession, "filial@example.com", "secret");
    now = new Date(now.getTime() + 2_000);
    await expect(gestao.listAdditional(ownerSession)).rejects.toMatchObject({
      code: "ADMIN_SESSION_EXPIRED",
    });
    expect(hub.logouts).toContain("client:filial-refresh-1");
  });

  it("encerra localmente a conta adicional se o hub falhar e não revela o titular", async () => {
    const hub = fakeHub({
      logout: async () => {
        throw new Error("hub-down");
      },
    });
    const { gestao, clientSessions } = sessions(hub);
    const ownerSession = clientSessions.create({
      owner: { id: "owner", hubOrigin: "https://hub.example", hubClientId: "client-owner" },
      accessToken: "owner-access",
      refreshToken: "owner-refresh",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await gestao.authenticateAdditional(ownerSession, "filial@example.com", "secret");
    const titular = await gestao.authenticateAdditional(
      ownerSession,
      "owner@example.com",
      "secret",
    );
    expect(titular.contas).toEqual([
      expect.objectContaining({ clientId: "client-filial", active: true }),
    ]);
    expect(JSON.stringify(titular)).not.toContain("private-account");
    clientSessions.remove(ownerSession);
    await expect(gestao.forgetClientBindings(ownerSession)).resolves.toBe("unconfirmed");
    await expect(gestao.listAdditional(ownerSession)).rejects.toMatchObject({
      code: "ADMIN_SESSION_EXPIRED",
    });
  });
});
