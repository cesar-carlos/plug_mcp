import { DomainError } from "../../../src/domain/errors/domain-error.js";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createPersonaAdministrationApp } from "../../../src/infrastructure/http/persona-v2-admin.js";
import type { PersonaAdministration } from "../../../src/application/persona-v2/administration.js";
import type { PersonaTemporarySetups } from "../../../src/application/persona-v2/setup.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import {
  ADMIN_JSON_BYTES,
  SETUP_FORM_BYTES,
  SETUP_FORM_TOO_LARGE,
  TOKEN_JSON_BYTES,
  UPLOAD_BYTES,
  adminBodyLimitBytes,
} from "../../../src/domain/persona-v2/admin-request-limits.js";
import { SilentTestLogger } from "../../helpers/silent-logger.js";

const personaId = randomUUID(),
  tokenId = randomUUID();
const base = `/api/admin/personas/${personaId}/tokens`;
const permissions = {
  sourceIds: [],
  externalOperationIds: [],
  administrative: [],
  skills: Array.from({ length: 400 }, () => ({
    skillId: randomUUID(),
    capabilities: ["consultar", "campo:" + "a".repeat(100)],
    effects: ["select"],
    requireHumanApproval: false,
  })),
};
const body = { name: "Teste sintético", expiresAt: null, permissions, delegation: permissions };

function fixture() {
  const logger = new SilentTestLogger();
  const setups = { complete: vi.fn().mockResolvedValue({ sourceId: randomUUID() }) };
  const administration = {
    login: vi
      .fn()
      .mockResolvedValue({ sessionId: "a".repeat(43), expiresAt: new Date(Date.now() + 60000) }),
    issueToken: vi.fn().mockResolvedValue({ tokenId, bearer: "synthetic" }),
    changeToken: vi.fn().mockResolvedValue({}),
  };
  const app = createPersonaAdministrationApp({
    logger,
    administration: administration as unknown as PersonaAdministration,
    setups: setups as unknown as PersonaTemporarySetups,
    crypto: new NodeCryptoAdapter("a".repeat(64)),
    publicBaseUrl: "http://localhost",
    ready: async () => true,
  });
  const agent = request.agent(app);
  async function login() {
    const response = await agent
      .post("/api/admin/login")
      .set("Host", "localhost")
      .set("Origin", "http://localhost")
      .send({ email: "test@example.com", password: "synthetic" });
    expect(response.status).toBe(200);
    return (response.body as { csrfToken: string }).csrfToken;
  }
  return { administration, agent, login, logger, setups };
}

describe("limites HTTP por rota da etapa M02", () => {
  it.each([0, 1])("aplica o teto do formulário de setup em bytes no limite + %i", async (extra) => {
    const { agent, setups, logger } = fixture();
    const path = "/app/setup/synthetic-code";
    const fields =
      "csrf=synthetic&ownerEmail=test%40example.com&ownerPassword=private-marker&data=";
    const payload = fields + "a".repeat(SETUP_FORM_BYTES - Buffer.byteLength(fields) + extra);
    expect(adminBodyLimitBytes(path, "POST")).toBe(24 * 1024);
    const response = await agent
      .post(path)
      .set("Host", "localhost")
      .set("Origin", "http://localhost")
      .type("form")
      .send(payload);
    expect(response.status).toBe(extra ? 413 : 200);
    expect(setups.complete).toHaveBeenCalledTimes(extra ? 0 : 1);
    if (extra) {
      expect(response.body).toMatchObject({
        error: { code: "REQUEST_TOO_LARGE", message: SETUP_FORM_TOO_LARGE },
      });
    }
    expect(response.text).not.toContain("private-marker");
    expect(JSON.stringify(logger.warnings)).not.toContain("private-marker");
  });

  it("não amplia o teto JSON comum ao distinguir upload e token", () => {
    expect(ADMIN_JSON_BYTES).toBe(64 * 1024);
    expect(adminBodyLimitBytes("/api/gestao/login", "POST")).toBe(ADMIN_JSON_BYTES);
    expect(adminBodyLimitBytes("/api/admin/contas/autenticar", "POST")).toBe(ADMIN_JSON_BYTES);
    expect(adminBodyLimitBytes("/api/admin/personas/" + personaId + "/tokens", "POST")).toBe(
      TOKEN_JSON_BYTES,
    );
    expect(adminBodyLimitBytes("/api/admin/client-auth/thumbnail", "POST")).toBe(UPLOAD_BYTES);
    expect(UPLOAD_BYTES).toBeGreaterThan(ADMIN_JSON_BYTES);
    expect(UPLOAD_BYTES).not.toBe(TOKEN_JSON_BYTES);
  });
});

describe("limites HTTP administrativos de tokens", () => {
  it("correlaciona excesso com bytes seguros e ignora identificador enviado pelo cliente", async () => {
    const f = fixture();
    const payload = { secret: "private-marker" + "a".repeat(TOKEN_JSON_BYTES) };
    const response = await f.agent
      .post(base + "?private-query")
      .set("X-Request-ID", "private-header")
      .send(payload);
    const requestId = response.get("X-Request-ID")!;
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.logger.warnings).toEqual([
      {
        message: "admin request too large",
        fields: {
          requestId,
          declaredBytes: Buffer.byteLength(JSON.stringify(payload)),
          limitBytes: TOKEN_JSON_BYTES,
        },
      },
      {
        message: "admin request rejected",
        fields: {
          requestId,
          supportId: requestId,
          route: "token.issue",
          method: "POST",
          reason: "request_failed",
          status: 413,
          limitBytes: TOKEN_JSON_BYTES,
        },
      },
    ]);
    expect(JSON.stringify(f.logger.warnings)).not.toMatch(/private|secret|capabilities/);
    const next = await f.agent.post(base).send(payload);
    expect(next.headers["x-request-id"]).not.toBe(requestId);
  });
  it.each([0, 1])("confere fronteira exata de bytes: teto + %i", async (extra) => {
    const f = fixture(),
      csrf = await f.login();
    const json = JSON.stringify(body);
    const payload = json + " ".repeat(TOKEN_JSON_BYTES - Buffer.byteLength(json) + extra);
    const response = await f.agent
      .post(base)
      .set("Host", "localhost")
      .set("Origin", "http://localhost")
      .set("x-csrf-token", csrf)
      .set("Content-Type", "application/json")
      .send(payload);
    expect(response.status).toBe(extra ? 413 : 201);
    expect(f.administration.issueToken).toHaveBeenCalledTimes(extra ? 0 : 1);
  });
  it.each(["", `/${tokenId}/editar`, `/${tokenId}/rotacionar`])(
    "aceita concessões maiores que 64 KiB em %s",
    async (suffix) => {
      const f = fixture(),
        csrf = await f.login();
      const payload = suffix ? { ...body, expectedVersion: 1 } : body;
      expect(Buffer.byteLength(JSON.stringify(payload))).toBeGreaterThan(65536);
      const response = await f.agent
        .post(base + suffix)
        .set("Host", "localhost")
        .set("Origin", "http://localhost")
        .set("x-csrf-token", csrf)
        .send(payload);
      expect(response.status).toBe(suffix ? 200 : 201);
      const method = suffix ? f.administration.changeToken : f.administration.issueToken;
      expect(method).toHaveBeenCalledExactlyOnceWith(
        "a".repeat(43),
        expect.objectContaining({ permissions, delegation: permissions }),
        ...(suffix ? [suffix.endsWith("rotacionar")] : []),
      );
    },
  );

  it.each(["", `/${tokenId}/editar`, `/${tokenId}/rotacionar`])(
    "recusa excesso sem chamar emissão ou alteração: %s",
    async (suffix) => {
      const f = fixture();
      const response = await f.agent
        .post(base + suffix)
        .send({ name: "á".repeat(TOKEN_JSON_BYTES) });
      expect(response.status).toBe(413);
      expect(response.body).toMatchObject({ error: { code: "REQUEST_TOO_LARGE" } });
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(JSON.stringify(response.body)).not.toContain("ááá");
      expect(f.administration.issueToken).not.toHaveBeenCalled();
      expect(f.administration.changeToken).not.toHaveBeenCalled();
    },
  );

  it.each(["/api/admin/personas", `${base}/${tokenId}/revogar`, "/mcp"])(
    "preserva 64 KiB em %s",
    async (path) => {
      const f = fixture();
      const response = await f.agent.post(path).send({ content: "a".repeat(65536) });
      expect(response.status).toBe(413);
      expect(response.body).toMatchObject({ error: { code: "REQUEST_TOO_LARGE" } });
    },
  );

  it("recusa origem cruzada no login antes de interpretar o corpo", async () => {
    const f = fixture();
    const response = await f.agent
      .post("/api/admin/login")
      .set("Host", "localhost")
      .set("Origin", "https://evil.example")
      .send({ content: "a".repeat(65536), password: "secret-fixture", email: "a@b.c" });
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ORIGIN_DENIED" } });
    expect(f.administration.login).not.toHaveBeenCalled();
  });

  it("aplica 64 KiB no login somente após a origem válida", async () => {
    const f = fixture();
    const response = await f.agent
      .post("/api/admin/login")
      .set("Host", "localhost")
      .set("Origin", "http://localhost")
      .send({ content: "a".repeat(65536) });
    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({ error: { code: "REQUEST_TOO_LARGE" } });
    expect(f.administration.login).not.toHaveBeenCalled();
  });

  it("o limite maior não contorna sessão/CSRF", async () => {
    const f = fixture();
    const response = await f.agent
      .post(base)
      .set("Host", "localhost")
      .set("Origin", "http://localhost")
      .send(body);
    expect(response.status).toBe(403);
    expect(f.administration.issueToken).not.toHaveBeenCalled();
  });
});

it.each([
  ["PLUG_SERVER_TIMEOUT", "tempo limite"],
  ["AGENT_UNAVAILABLE", "indisponível"],
  ["PERMISSION_DENIED", "não autoriza"],
] as const)("console distingue falha %s sem expor upstream", async (code, message) => {
  const f = fixture();
  const csrf = await f.login();
  f.administration.issueToken.mockRejectedValueOnce(
    new DomainError({
      code,
      message: "private-upstream",
      hint: "private-secret",
      source: "plug_server_http",
    }),
  );
  const response = await f.agent
    .post(base)
    .set("Host", "localhost")
    .set("Origin", "http://localhost")
    .set("x-csrf-token", csrf)
    .send(body);
  expect(response.body.error.code).toBe(code);
  expect(response.body.error.message).toContain(message);
  expect(JSON.stringify(response.body)).not.toContain("private-");
  expect(f.logger.warnings).toContainEqual({
    message: "admin upstream request failed",
    fields: {
      requestId: response.get("X-Request-ID"),
      supportId: response.body.error.supportId,
      errorCode: code,
      status: response.status,
      source: "plug_server_http",
    },
  });
  expect(f.administration.issueToken).toHaveBeenCalledTimes(1);
});
