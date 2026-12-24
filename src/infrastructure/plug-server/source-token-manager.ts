import type { CryptoPort } from "../../domain/ports/crypto.port.js";
import type { SourceIdentityBindingPort } from "../../domain/ports/gestao-fonte-identity.port.js";
import type {
  PlugHubTokens,
  PlugServerGatewayPort,
} from "../../domain/ports/plug-server-gateway.port.js";
import type { SourceCredentialPort } from "../../domain/ports/source-credential.port.js";
import { PersonaV2Error, type Source } from "../../domain/persona-v2/model.js";
import { DomainError } from "../../domain/errors/domain-error.js";

interface Session {
  readonly tokens: PlugHubTokens;
  readonly expiresAt: number;
}

/** Expiry is only a cache bound; the hub still authenticates every request. */
const cacheDeadline = (token: string, now: number): number => {
  try {
    const payload: unknown = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    );
    if (
      typeof payload === "object" &&
      payload !== null &&
      "exp" in payload &&
      typeof payload.exp === "number" &&
      Number.isFinite(payload.exp)
    ) {
      return Math.min(now + 300_000, payload.exp * 1000 - 5_000);
    }
  } catch {
    // Opaque tokens retain the conservative cache bound.
  }
  return now + 30_000;
};

const cacheKey = (
  source: Source,
  credentialId: string,
  credentialVersion: number,
  identityRevision: number,
): string => `${source.personaId}:${credentialId}:${credentialVersion}:${identityRevision}`;

/** Sessions and in-flight logins are scoped to credential identity + version, never owner/email. */
export class SourceTokenManager {
  private readonly sessions = new Map<string, Session>();
  private readonly pending = new Map<string, { promise: Promise<string>; valid: boolean }>();
  constructor(
    private readonly credentials: SourceCredentialPort,
    private readonly hub: Pick<PlugServerGatewayPort, "login"> &
      Partial<Pick<PlugServerGatewayPort, "getClientProfile">>,
    private readonly crypto: CryptoPort,
    private readonly now: () => number = Date.now,
    private readonly identity?: SourceIdentityBindingPort,
  ) {}

  /** A late rejection must not evict a newer JWT or replay the failed request. */
  async observe<T>(accessToken: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (
        error instanceof DomainError &&
        error.code === "USER_AUTH_EXPIRED" &&
        error.source === "plug_server_http"
      ) {
        for (const [key, session] of this.sessions) {
          if (session.tokens.accessToken === accessToken) this.sessions.delete(key);
        }
      }
      throw error;
    }
  }

  async getAccessToken(source: Source): Promise<string> {
    const credential = await this.credentials.find(source.personaId, source.credentialId);
    if (credential?.version !== source.credentialVersion || !source.active) {
      this.invalidate(source.credentialId);
      throw new PersonaV2Error(
        "STALE_AUTHORIZATION",
        "Credencial da fonte foi alterada ou removida.",
      );
    }
    const binding = this.identity
      ? await this.identity.sourceClient(source.personaId, source.id)
      : credential.clientBinding;
    if (this.identity && !binding) {
      this.invalidate(source.credentialId);
      throw new PersonaV2Error(
        "STALE_AUTHORIZATION",
        "Client da fonte exige confirmação explícita no vínculo.",
      );
    }
    const identityRevision = binding?.identityRevision ?? 0;
    const key =
      cacheKey(source, credential.id, credential.version, identityRevision) +
      ":" +
      (binding?.hubClientId ?? "");
    const session = this.sessions.get(key);
    if (session && session.expiresAt > this.now()) {
      return session.tokens.accessToken;
    }
    const pending = this.pending.get(key);
    if (pending) {
      return pending.promise;
    }
    const attempt = { valid: true, promise: Promise.resolve("") };
    const login = async (): Promise<string> => {
      const tokens = await this.hub.login(
        this.crypto.decrypt(credential.emailEnc),
        this.crypto.decrypt(credential.passwordEnc),
      );
      if (binding && !this.hub.getClientProfile) {
        throw new PersonaV2Error(
          "CAPABILITY_UNAVAILABLE",
          "Perfil Client da fonte indisponível para validar o login técnico.",
        );
      }
      if (this.hub.getClientProfile) {
        const profile = await this.hub.getClientProfile(tokens.accessToken);
        if (!profile.active || !profile.clientId) {
          throw new PersonaV2Error("AUTHORIZATION_DENIED", "Client da fonte inativo.");
        }
        if (binding && profile.clientId !== binding.hubClientId) {
          this.invalidate(source.credentialId);
          throw new PersonaV2Error(
            "STALE_AUTHORIZATION",
            "Login técnico não corresponde ao Client confirmado da fonte.",
            { authorizationReason: "identity_invalid" },
          );
        }
      }
      const current = await this.credentials.find(source.personaId, source.credentialId);
      const currentBinding = this.identity
        ? await this.identity.sourceClient(source.personaId, source.id)
        : current?.clientBinding;
      if (
        !attempt.valid ||
        current?.version !== credential.version ||
        currentBinding?.hubClientId !== binding?.hubClientId ||
        (currentBinding?.identityRevision ?? 0) !== identityRevision
      ) {
        throw new PersonaV2Error("STALE_AUTHORIZATION", "Credencial mudou durante autenticação.");
      }
      for (const [id, entry] of this.sessions) {
        if (entry.expiresAt <= this.now()) {
          this.sessions.delete(id);
        }
      }
      // Bound reuse by JWT expiry and a local ceiling; never cache authority.
      if (this.sessions.size >= 1000) {
        this.sessions.delete(this.sessions.keys().next().value!);
      }
      this.sessions.set(key, { tokens, expiresAt: cacheDeadline(tokens.accessToken, this.now()) });
      return tokens.accessToken;
    };
    const promise = login();
    attempt.promise = promise;
    this.pending.set(key, attempt);
    try {
      return await promise;
    } finally {
      if (this.pending.get(key) === attempt) {
        this.pending.delete(key);
      }
    }
  }

  invalidate(credentialId: string): void {
    for (const key of this.sessions.keys()) {
      if (key.split(":")[1] === credentialId) {
        this.sessions.delete(key);
      }
    }
    for (const [key, attempt] of this.pending) {
      if (key.split(":")[1] === credentialId) {
        attempt.valid = false;
        this.pending.delete(key);
      }
    }
  }
}
