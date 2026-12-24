import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { GestaoWebSessions } from "../../../src/application/persona-v2/gestao-web-sessions.js";
import type { PersonaAdministration } from "../../../src/application/persona-v2/administration.js";
import type {
  GestaoAuthenticationPort,
  GestaoHubTokens,
  GestaoIdentity,
} from "../../../src/domain/ports/gestao-web.port.js";
import { ADMIN_JSON_BYTES } from "../../../src/domain/persona-v2/admin-request-limits.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { createPersonaAdministrationApp } from "../../../src/infrastructure/http/persona-v2-admin.js";
import { createProfileTransport } from "../../../src/infrastructure/http/persona-v2-profile-transport.js";
import { MemoryAdministrativeSessions } from "../../../src/infrastructure/persistence/persona-v2/admin-sessions.js";
import { MemoryGestaoSessions } from "../../../src/infrastructure/persistence/persona-v2/gestao-sessions.js";
import { SilentTestLogger } from "../../helpers/silent-logger.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));

function hub(): GestaoAuthenticationPort & { logouts: string[] } {
  const clients: Record<string, { identity: GestaoIdentity; tokens: GestaoHubTokens }> = {
    "owner@example.com": {
      identity: { kind: "client", clientId: "client-owner", active: true },
      tokens: { accessToken: "owner-access", refreshToken: "owner-refresh" },
    },
    "filial@example.com": {
      identity: { kind: "client", clientId: "client-filial", active: true },
      tokens: { accessToken: "filial-access", refreshToken: "filial-refresh" },
    },
  };
  const users: Record<string, { identity: GestaoIdentity; tokens: GestaoHubTokens }> = {
    "owner@example.com": {
      identity: { kind: "gestao", userId: "user-1", active: true, admin: false },
      tokens: { accessToken: "user-access", refreshToken: "user-refresh" },
    },
  };
  const logouts: string[] = [];
  return {
    hubOrigin: "https://hub.example",
    logouts,
    async login(profile, email, password) {
      const row = profile === "gestao" ? users[email] : clients[email];
      if (!row || password !== "secret") throw new Error("private-hub");
      return row.tokens;
    },
    async refresh() {
      return { outcome: "incomplete" };
    },
    async logout(profile, token) {
      logouts.push(`${profile}:${token}`);
      return "revoked";
    },
    async profile(profile, accessToken) {
      const rows = Object.values(profile === "gestao" ? users : clients);
      const match = rows.find((row) => row.tokens.accessToken === accessToken);
      if (!match) throw new Error("missing");
      return match.identity;
    },
  };
}

function fixture() {
  const logger = new SilentTestLogger();
  const clientSessions = new MemoryAdministrativeSessions(crypto);
  const userSessions = new MemoryGestaoSessions(crypto);
  const identityHub = hub();
  const gestao = new GestaoWebSessions(
    crypto,
    () => new Date(),
    identityHub,
    userSessions,
    clientSessions,
  );
  const administration = {
    login: vi.fn(async () => {
      const expiresAt = new Date(Date.now() + 60_000);
      const sessionId = clientSessions.create({
        owner: { id: "owner", hubOrigin: "https://hub.example", hubClientId: "client-owner" },
        accessToken: "owner-access",
        refreshToken: "owner-refresh",
        expiresAt,
      });
      return { sessionId, expiresAt };
    }),
    endSession: vi.fn(async (sessionId: string) => {
      clientSessions.remove(sessionId);
      return { local: true as const, remote: "skipped" as const };
    }),
    logout: vi.fn((sessionId: string) => clientSessions.remove(sessionId)),
    listPersonas: vi.fn(async () => {
      throw new Error("SQL da listagem de personas não deveria executar");
    }),
  };
  const app = createPersonaAdministrationApp({
    logger,
    administration: administration as unknown as PersonaAdministration,
    profileTransport: createProfileTransport({ gestao, crypto }),
    crypto,
    publicBaseUrl: "http://localhost",
    ready: async () => true,
  });
  return { app, administration, gestao, clientSessions, userSessions, logger, identityHub };
}

const origin = { Host: "localhost", Origin: "http://localhost" };

describe("transporte HTTP por perfil", () => {
  it("mantém duas sessões no mesmo navegador e isola logout", async () => {
    const { app, administration } = fixture();
    const agent = request.agent(app);
    const client = await agent.post("/api/admin/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    const gestao = await agent.post("/api/gestao/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    expect(client.status).toBe(200);
    expect(gestao.status).toBe(200);
    const clientCookies = client.headers["set-cookie"];
    const gestaoCookies = gestao.headers["set-cookie"];
    expect(String(clientCookies)).toContain("persona_admin=");
    expect(String(gestaoCookies)).toContain("persona_gestao=");
    const sessao = await agent
      .get("/api/gestao/sessao")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken);
    expect(sessao.body).toMatchObject({ profile: "gestao", userId: "user-1", admin: false });
    const contas = await agent
      .post("/api/admin/contas/autenticar")
      .set(origin)
      .set("x-csrf-token", client.body.csrfToken)
      .send({ email: "filial@example.com", password: "secret" });
    expect(contas.body.ownerClientId).toBe("client-owner");
    expect(contas.body.contas[0].clientId).toBe("client-filial");
    const logoutGestao = await agent
      .post("/api/gestao/logout")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken);
    expect(logoutGestao.status).toBe(204);
    const after = await agent
      .get("/api/gestao/sessao")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken);
    expect(after.status).toBe(403);
    const stillClient = await agent
      .get("/api/admin/contas")
      .set(origin)
      .set("x-csrf-token", client.body.csrfToken);
    expect(stillClient.status).toBe(200);
    expect(administration.endSession).not.toHaveBeenCalled();
  });

  it("recusa logout sem prova CSRF e origem cruzada antes do segredo", async () => {
    const { app, administration } = fixture();
    const agent = request.agent(app);
    const login = await agent.post("/api/gestao/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    const withoutProof = await agent.post("/api/gestao/logout").set(origin);
    expect(withoutProof.status).toBe(403);
    const still = await agent
      .get("/api/gestao/sessao")
      .set(origin)
      .set("x-csrf-token", login.body.csrfToken);
    expect(still.status).toBe(200);
    const crossed = await agent
      .post("/api/gestao/login")
      .set("Host", "localhost")
      .set("Origin", "https://evil.example")
      .send({ email: "owner@example.com", password: "secret-fixture" });
    expect(crossed.status).toBe(403);
    expect(crossed.body.error.code).toBe("ORIGIN_DENIED");
    expect(JSON.stringify(crossed.body)).not.toContain("secret-fixture");
    expect(administration.login).not.toHaveBeenCalled();
  });

  it("expira a sessão de gestão após reinício do processo", async () => {
    const first = fixture();
    const login = await request(first.app).post("/api/gestao/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    const cookie = login.headers["set-cookie"]?.[0];
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    const second = fixture();
    const late = await request(second.app)
      .get("/api/gestao/sessao")
      .set(origin)
      .set("Cookie", cookie ?? "")
      .set("x-csrf-token", login.body.csrfToken);
    expect(late.status).toBe(401);
    expect(late.body.error.code).toBe("ADMIN_SESSION_EXPIRED");
    expect(late.body.error.supportId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("logout Client não afeta a sessão User e revoga o refresh adicional", async () => {
    const { app, administration, identityHub } = fixture();
    const agent = request.agent(app);
    const client = await agent.post("/api/admin/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    const gestao = await agent.post("/api/gestao/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    const contas = await agent
      .post("/api/admin/contas/autenticar")
      .set(origin)
      .set("x-csrf-token", client.body.csrfToken)
      .send({ email: "filial@example.com", password: "secret" });
    expect(contas.status).toBe(200);
    const logoutClient = await agent
      .post("/api/admin/logout")
      .set(origin)
      .set("x-csrf-token", client.body.csrfToken);
    expect(logoutClient.status).toBe(204);
    expect(administration.endSession).toHaveBeenCalledOnce();
    expect(identityHub.logouts).toContain("client:filial-refresh");
    const stillGestao = await agent
      .get("/api/gestao/sessao")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken);
    expect(stillGestao.status).toBe(200);
    expect(stillGestao.body).toMatchObject({ profile: "gestao", userId: "user-1" });
    expect(identityHub.logouts).not.toContain("gestao:user-refresh");
  });

  it("recusa GET /api/admin/personas só com cookie de gestão, sem SQL", async () => {
    const { app, administration } = fixture();
    const agent = request.agent(app);
    const gestao = await agent.post("/api/gestao/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    expect(String(gestao.headers["set-cookie"])).toContain("persona_gestao=");
    expect(String(gestao.headers["set-cookie"])).not.toContain("persona_admin=");
    const personas = await agent
      .get("/api/admin/personas")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken);
    expect([401, 403]).toContain(personas.status);
    expect(administration.listPersonas).not.toHaveBeenCalled();
    expect(JSON.stringify(personas.body)).not.toContain("SQL da listagem");
  });

  it("preserva 64 KiB nas rotas de gestão e contas", async () => {
    const { app } = fixture();
    const agent = request.agent(app);
    const oversized = { email: "a@b.c", password: "x".repeat(ADMIN_JSON_BYTES) };
    const gestao = await agent.post("/api/gestao/login").set(origin).send(oversized);
    expect(gestao.status).toBe(413);
    const client = await agent.post("/api/admin/login").set(origin).send({
      email: "owner@example.com",
      password: "secret",
    });
    const contas = await agent
      .post("/api/admin/contas/autenticar")
      .set(origin)
      .set("x-csrf-token", client.body.csrfToken)
      .send(oversized);
    expect(contas.status).toBe(413);
  });
});
