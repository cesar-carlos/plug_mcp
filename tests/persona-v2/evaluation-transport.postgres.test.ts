import pg from "pg";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { composePersonaV2 } from "../../src/composition/compose-persona-v2.js";
import { testConfig } from "../../src/config/env.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import type { PlugServerGatewayPort } from "../../src/domain/ports/plug-server-gateway.port.js";
import { withReviewDeadline } from "../helpers/review-deadline.js";
import { dropPersonaFixtureDatabase } from "../helpers/persona-fixture-cleanup.js";
import { queryTraining } from "../helpers/persona-v2-training.js";
import { openFixtureSession } from "../../scripts/evaluation/transport.js";

// Real MCP and PostgreSQL. The gateway is a fixture, not evidence of a Hub or agent deployment.
it("evaluates discovery and a restricted read through the persisted MCP, then refuses access", async () => {
  const adminUrl = new URL(personaV2TestDatabaseUrl());
  adminUrl.pathname = "/postgres";
  const admin = new pg.Pool({ connectionString: adminUrl.href });
  const control = "persona_operator_" + randomUUID().replaceAll("-", "") + "_test";
  const runId = "se7e_persona_" + randomUUID().replaceAll("-", "").slice(0, 12) + "_test";
  const sourceDb = new pg.Pool({ connectionString: new URL("/" + runId, adminUrl).href });
  const server = createServer();
  const observed = { mcp: "a".repeat(40), hub: "b".repeat(40), agent: "c".repeat(40) };
  const identityHash = "d".repeat(64);
  let hasControl = false,
    hasSource = false;
  let runtime: Awaited<ReturnType<typeof composePersonaV2>> | undefined;
  let revoked = false;
  const execute = vi.fn<PlugServerGatewayPort["executeSql"]>(async (input) => {
    expect(input.database).toBe(runId);
    expect(input.sql).toBe(queryTraining().sqlModel);
    const result = await sourceDb.query("SELECT id, amount FROM orders WHERE id > $1 ORDER BY id", [
      input.params?.minimum,
    ]);
    return { columns: result.fields.map((f) => f.name), rows: result.rows, truncated: false };
  });
  const hub: PlugServerGatewayPort = {
    login: async () => ({ accessToken: "fixture", refreshToken: "fixture" }),
    getClientProfile: async () => ({ clientId: "fixture", active: true }),
    refresh: vi.fn(),
    requestAgentAccess: vi.fn(),
    putClientToken: vi.fn(),
    getAgentAccessStatus: async (_jwt, agentId) => ({
      agentId,
      state: "approved",
      sourceIdentity: 1,
      hasClientToken: true,
      isHubConnected: true,
    }),
    getClientTokenPolicy: async () => ({
      allTables: true,
      tables: [],
      fullPolicy: {
        allViews: false,
        allPermissions: false,
        revoked,
        database: runId,
        globalPermissions: { read: true, update: false, delete: false, ddl: false },
        rules: [],
      },
    }),
    describeSource: async () => ({
      contractVersion: 1,
      database: runId,
      dialect: "postgres",
      identityHash,
      identityKind: "native",
      engineVersion: "fixture",
      verifiedAt: new Date().toISOString(),
    }),
    executeSql: execute,
  };
  try {
    vi.stubEnv("GIT_SHA", observed.mcp);
    await admin.query('CREATE DATABASE "' + control + '"');
    hasControl = true;
    await admin.query('CREATE DATABASE "' + runId + '"');
    hasSource = true;
    await sourceDb.query(
      "CREATE TABLE orders(id int PRIMARY KEY, amount numeric(12,2)); INSERT INTO orders VALUES(1,10.25),(2,8)",
    );
    const url = new URL("/" + control, adminUrl).href;
    await applyPersonaMigrations(url);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No fixture port");
    const origin = "http://127.0.0.1:" + address.port;
    runtime = await composePersonaV2(testConfig({ DATABASE_URL: url, PUBLIC_BASE_URL: origin }), {
      hub,
      ownerAuth: {
        hubOrigin: "http://hub.fixture.test",
        login: async () => ({ accessToken: "test" }),
        profile: async () => ({ clientId: "owner-client", active: true }),
      },
    });
    server.on("request", runtime.app);
    const login = await request(server)
      .post("/api/admin/login")
      .set("Origin", origin)
      .send({ email: "owner@fixture.test", password: "fixture-password" })
      .expect(200);
    const cookie = (login.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
    const post = (path: string, body: object, status = 201) =>
      request(server)
        .post(path)
        .set("Origin", origin)
        .set("Cookie", cookie)
        .set("X-CSRF-Token", login.body.csrfToken)
        .send(withReviewDeadline(path, body))
        .expect(status);
    const personaId = (
      await post("/api/admin/personas", {
        name: "Evaluation",
        specialty: "Pedidos",
        instructions: "",
      })
    ).body.persona.id as string;
    const root = "/api/admin/personas/" + personaId;
    const source = (
      await post(root + "/fontes", {
        name: "ERP",
        purpose: "Pedidos",
        environment: "test",
        agentId: randomUUID(),
        dialect: "postgres",
        email: "fixture@fixture.test",
        password: "fixture-password",
        clientToken: randomUUID(),
      })
    ).body.fonte;
    expect(source.database).toBe(runId);
    const sourceId = source.id as string;
    const skillId = (
      await post(root + "/skills", {
        slug: "orders",
        kind: "consulta",
        name: "Pedidos",
        training: queryTraining(sourceId),
      })
    ).body.skill.id as string;
    const path = root + "/skills/" + skillId;
    const preview = (await post(path + "/preview", {}, 200)).body;
    const pub = (await post(path + "/publicar", { confirmationHash: preview.confirmationHash }))
      .body.publication;
    const empty = { sourceIds: [], skills: [], externalOperationIds: [], administrative: [] };
    const permissions = {
      ...empty,
      sourceIds: [sourceId],
      skills: [
        {
          skillId,
          capabilities: preview.package.requiredCapabilities,
          effects: ["select"],
          requireHumanApproval: false,
        },
      ],
    };
    const issued = (
      await post(root + "/tokens", {
        name: "Evaluation",
        permissions,
        delegation: empty,
        expiresAt: null,
      })
    ).body;
    const session = await openFixtureSession(
      {
        runId,
        observed,
        port: address.port,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        personaId,
        tokenId: issued.tokenId,
        tokenVersion: 1,
        bearer: issued.bearer,
        permissions,
        sources: [
          {
            id: sourceId,
            database: runId,
            dialect: "postgres",
            environment: "test",
            identityHash,
            inspectedIdentityHash: identityHash,
          },
        ],
        publications: [{ id: skillId, sourceId, publicationId: pub.id, hash: pub.hash }],
      },
      observed,
    );
    try {
      expect(
        (await session.callTool("buscar_contexto", { pergunta: "pedidos" })).content,
      ).toMatchObject({ matches: [{ skillId }] });
      const read = await session.callTool("obter_skill", { slug: "orders" });
      const args = { fonteId: sourceId, skillIds: [skillId], params: { minimum: 1 } };
      const selected = await session.callTool("consultar_dados", args);
      expect(selected.content).toMatchObject({ rows: [{ id: 2, amount: "8.00" }] });
      expect(selected.evidence).toMatchObject({
        status: "complete",
        resultRows: [{ id: 2, amount: "8.00" }],
        bindings: read.evidence!.bindings,
        authorityRevision: read.evidence!.authorityRevision,
      });
      revoked = true;
      expect((await session.callTool("consultar_dados", args)).evidence).toMatchObject({
        status: "denied",
        queryDenied: true,
        diagnostic: { code: "AUTHORIZATION_DENIED" },
      });
      await expect(session.callTool("consultar_dados", args)).rejects.toThrow();
      expect(execute).toHaveBeenCalledTimes(1);
    } finally {
      await session.close();
    }
  } finally {
    vi.unstubAllEnvs();
    try {
      await server[Symbol.asyncDispose]();
      await runtime?.close();
      await sourceDb.end();
      if (hasSource) await admin.query('DROP DATABASE "' + runId + '"');
      if (hasControl) await dropPersonaFixtureDatabase(admin, control);
    } finally {
      await admin.end();
    }
  }
}, 60000);
