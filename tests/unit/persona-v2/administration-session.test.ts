import { describe, expect, it } from "vitest";
import { GestaoWebSessions } from "../../../src/application/persona-v2/gestao-web-sessions.js";
import { PersonaAdministration } from "../../../src/application/persona-v2/administration.js";
import { DomainError } from "../../../src/domain/errors/domain-error.js";
import type {
  GestaoAuthenticationPort,
  GestaoHubTokens,
  GestaoIdentity,
} from "../../../src/domain/ports/gestao-web.port.js";
import type {
  OwnerAuthenticationPort,
  PersonaServices,
} from "../../../src/domain/ports/persona-v2.port.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { MemoryAdministrativeSessions } from "../../../src/infrastructure/persistence/persona-v2/admin-sessions.js";
import { MemoryGestaoSessions } from "../../../src/infrastructure/persistence/persona-v2/gestao-sessions.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function expiredRemote(): DomainError {
  return new DomainError({
    code: "USER_AUTH_EXPIRED",
    message: "expired",
    hint: "hint",
    source: "plug_server_http",
    stage: "client.me",
  });
}

function administrationFixture(ownerAuth: OwnerAuthenticationPort) {
  const sessions = new MemoryAdministrativeSessions(crypto);
  const owner = { id: "owner", hubOrigin: ownerAuth.hubOrigin, hubClientId: "client-owner" };
  const services = {
    crypto,
    now: () => new Date(),
    sessions,
    ownerAuth,
    repository: {
      transaction: async (
        _locks: unknown,
        fn: (tx: { owner: () => Promise<typeof owner> }) => Promise<unknown>,
      ) => fn({ owner: async () => owner }),
    },
  } as unknown as PersonaServices;
  return { admin: new PersonaAdministration(services), sessions };
}

describe("PersonaAdministration sessão Client H035/H036", () => {
  it("trata 204 sem refresh como renovação incompleta e não instala access novo", async () => {
    const logouts: string[] = [];
    let profiles = 0;
    const ownerAuth: OwnerAuthenticationPort = {
      hubOrigin: "https://hub.example",
      login: async () => ({ accessToken: "owner-access", refreshToken: "owner-refresh" }),
      profile: async (accessToken) => {
        profiles += 1;
        if (profiles === 1 && accessToken === "owner-access") {
          return { clientId: "client-owner", active: true };
        }
        throw expiredRemote();
      },
      refresh: async () => null,
      logout: async (refreshToken) => {
        logouts.push(refreshToken);
        return true;
      },
    };
    const { admin, sessions } = administrationFixture(ownerAuth);
    const login = await admin.login("owner@example.com", "secret");
    await expect(admin.validateSession(login.sessionId)).rejects.toMatchObject({
      code: "ADMIN_SESSION_EXPIRED",
    });
    expect(sessions.find(login.sessionId, new Date())).toBeNull();
    expect(logouts).not.toContain("invented-refresh");
  });

  it("descarta access tardio e revoga o refresh sucessor na corrida com logout", async () => {
    const gate = deferred<{ accessToken: string; refreshToken: string } | null>();
    const started = deferred<void>();
    const logouts: string[] = [];
    let accessLive = true;
    const ownerAuth: OwnerAuthenticationPort = {
      hubOrigin: "https://hub.example",
      login: async () => ({ accessToken: "owner-access", refreshToken: "owner-refresh" }),
      profile: async (accessToken) => {
        if (accessLive && accessToken === "owner-access") {
          return { clientId: "client-owner", active: true };
        }
        if (accessToken === "late-access") {
          return { clientId: "client-owner", active: true };
        }
        throw expiredRemote();
      },
      refresh: async () => {
        started.resolve();
        return gate.promise;
      },
      logout: async (refreshToken) => {
        logouts.push(refreshToken);
        return true;
      },
    };
    const { admin, sessions } = administrationFixture(ownerAuth);
    const login = await admin.login("owner@example.com", "secret");
    accessLive = false;
    const renewal = admin.validateSession(login.sessionId);
    await started.promise;
    const ended = await admin.endSession(login.sessionId);
    expect(ended).toEqual({ local: true, remote: "revoked" });
    gate.resolve({ accessToken: "late-access", refreshToken: "late-refresh" });
    await expect(renewal).rejects.toMatchObject({ code: "ADMIN_SESSION_EXPIRED" });
    expect(logouts).toContain("owner-refresh");
    expect(logouts).toContain("late-refresh");
    expect(sessions.find(login.sessionId, new Date())).toBeNull();
  });

  it("logout Client não afeta a sessão User de gestão", async () => {
    const users: Record<string, { identity: GestaoIdentity; tokens: GestaoHubTokens }> = {
      "owner@example.com": {
        identity: { kind: "gestao", userId: "user-1", active: true, admin: false },
        tokens: { accessToken: "user-access", refreshToken: "user-refresh" },
      },
    };
    const gestaoHub: GestaoAuthenticationPort & { logouts: string[] } = {
      hubOrigin: "https://hub.example",
      logouts: [],
      login: async (profile, email) => {
        const row = users[email];
        if (profile !== "gestao" || !row) throw new Error("unexpected");
        return row.tokens;
      },
      refresh: async () => ({ outcome: "incomplete" }),
      logout: async (profile, token) => {
        gestaoHub.logouts.push(`${profile}:${token}`);
        return "revoked";
      },
      profile: async (_profile, accessToken) => {
        const match = Object.values(users).find((row) => row.tokens.accessToken === accessToken);
        if (!match) throw new Error("missing");
        return match.identity;
      },
    };
    const gestao = new GestaoWebSessions(
      crypto,
      () => new Date(),
      gestaoHub,
      new MemoryGestaoSessions(crypto),
      new MemoryAdministrativeSessions(crypto),
    );
    const userLogin = await gestao.loginGestao("owner@example.com", "secret");
    const ownerAuth: OwnerAuthenticationPort = {
      hubOrigin: "https://hub.example",
      login: async () => ({ accessToken: "owner-access", refreshToken: "owner-refresh" }),
      profile: async () => ({ clientId: "client-owner", active: true }),
      logout: async () => true,
    };
    const { admin } = administrationFixture(ownerAuth);
    const clientLogin = await admin.login("owner@example.com", "secret");
    await admin.endSession(clientLogin.sessionId);
    await expect(gestao.readGestao(userLogin.sessionId)).resolves.toMatchObject({
      profile: "gestao",
      userId: "user-1",
    });
    expect(gestaoHub.logouts).toEqual([]);
  });
});
