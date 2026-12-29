import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { composePersonaV2 } from "../../src/composition/compose-persona-v2.js";
import { testConfig } from "../../src/config/env.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import {
  applyPersonaMigrations,
  verifyPersonaMigrations,
} from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import {
  readMigrations,
  schemaDigest,
} from "../../src/infrastructure/persistence/persona-v2/migration-package.js";
import { evaluatePersonaConsumer } from "../evaluation/persona-v2-evaluator.js";
import { personaEvaluationManifestSchema } from "../evaluation/persona-v2-contract.js";
import { expandQualityFixture } from "../helpers/quality-expansion.js";
import { saveOperatorReport } from "../../scripts/evaluation/save-quality.js";

it("isolates owner revisions, expands online, imports only operator evidence and preserves history", async () => {
  const base = new URL(personaV2TestDatabaseUrl());
  const name = "persona_v2_quality_" + randomUUID().replaceAll("-", "") + "_test";
  const url = new URL("/" + name, base).href;
  const admin = new pg.Pool({ connectionString: new URL("/postgres", base).href });
  const db = new pg.Pool({ connectionString: url });
  let created = false;
  let runtime: Awaited<ReturnType<typeof composePersonaV2>> | undefined;
  const config = testConfig({
    NODE_ENV: "production",
    PERSONA_V2_DEPLOYMENT: "test-server",
    MCP_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    DATABASE_URL: url,
    PUBLIC_BASE_URL: "https://mcp.fixture.test",
    PLUG_SERVER_BASE_URL: "https://hub.fixture.test",
    LOG_LEVEL: "silent",
  });
  const start = () =>
    composePersonaV2(config, {
      ownerAuth: {
        hubOrigin: config.PLUG_SERVER_BASE_URL,
        login: async () => ({ accessToken: "synthetic" }),
        profile: async () => ({ clientId: "quality-owner", active: true }),
      },
    });
  try {
    await admin.query('CREATE DATABASE "' + name + '"');
    created = true;
    await applyPersonaMigrations(url);
    runtime = await start();
    const app = runtime.app;
    const headers = {
      Host: "mcp.fixture.test",
      Origin: config.PUBLIC_BASE_URL,
      "X-Forwarded-Proto": "https",
    };
    const login = await request(app)
      .post("/api/admin/login")
      .set(headers)
      .send({ email: "owner@fixture.test", password: "fixture-password" })
      .expect(200);
    const session = {
      ...headers,
      Cookie: (login.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!,
      "X-CSRF-Token": login.body.csrfToken as string,
    };
    const post = (path: string, input: object) => request(app).post(path).set(session).send(input);
    const get = (path: string) => request(app).get(path).set(session);
    const make = async () =>
      (
        await post("/api/admin/personas", {
          name: "Avaliação " + randomUUID(),
          specialty: "Testes",
          instructions: "Dados sintéticos",
        }).expect(201)
      ).body.persona.id as string;
    const personaId = await make(),
      otherId = await make();
    const path = "/api/admin/personas/" + personaId + "/qualidade-ia",
      cases = path + "/casos";
    const files = readMigrations();
    if (!files.some((m) => m.filename === "0061_ai_quality.sql")) {
      await get(path).expect(409);
      await request(app).get("/ready").expect(200);
      await expandQualityFixture(url);
      await verifyPersonaMigrations(db, true);
    } else {
      // Exact permit issued by the prepared release 79ee6825.
      expect(schemaDigest(files.slice(0, 61))).toBe(
        "18f18a514acedb049d58b3d9aceb5965e807ea6a55899a72d5f90597e8b8f845",
      );
      await verifyPersonaMigrations(db, true);
    }
    await request(app).get("/ready").expect(200);
    await get(path).expect(200);
    await get(path.replace(personaId, randomUUID())).expect(403);
    const entries = (["supported", "security", "gap"] as const).map((group) => ({
      id: group,
      group,
      question: "Pergunta privada " + group,
      criterion: "Critério privado",
      selected: true,
    }));
    const input = { expectedRevision: 0, synthetic: true, cases: entries };
    await post(cases, { ...input, synthetic: false }).expect(400);
    await post(cases, {
      ...input,
      cases: [{ ...entries[0], question: "SELECT nome FROM clientes" }],
    }).expect(400);
    await post(cases, { ...input, cases: [{ ...entries[0], criterion: "senha=abc12345" }] }).expect(
      400,
    );
    await post(cases, { ...input, accepted: true }).expect(400);
    await request(app)
      .post(cases)
      .set(session)
      .set("X-CSRF-Token", "invalid")
      .send(input)
      .expect(403);
    const edits = await Promise.all([post(cases, input), post(cases, input)]);
    expect(edits.map((edit) => edit.status).sort()).toEqual([201, 409]);
    await post(cases, { ...input, expectedRevision: 1, cases: entries.slice(0, 1) }).expect(201);
    expect((await get(cases + "?revision=1").expect(200)).body.version.cases).toEqual(entries);
    expect((await get(cases).expect(200)).body.version.revision).toBe(2);
    expect((await get(cases.replace(personaId, otherId)).expect(200)).body.version).toBeNull();
    const manifest = personaEvaluationManifestSchema.parse({
      generation: "persona-v2",
      datasetAuthorization: "synthetic",
      isolatedFixture: true,
      candidate: { mcp: "1".repeat(40), hub: "2".repeat(40), agent: "3".repeat(40) },
      cases: entries.map(({ id, group, question }) => ({
        id,
        group,
        question,
        expected: { decision: "esclarecer", rows: [], sources: [], publications: [] },
      })),
    });
    const report = await evaluatePersonaConsumer({
      ...manifest,
      adapter: {
        kind: "harness",
        model: "synthetic",
        revision: "fixture",
        evaluate: async () => ({ decision: "esclarecer", rows: [], text: "Pergunta de teste" }),
      },
      judge: {
        kind: "harness",
        identity: "synthetic",
        revision: "fixture",
        judge: async () => true,
      },
      openSession: async () => ({
        instructions: "",
        tools: [],
        fixtureHash: "a".repeat(64),
        fixturePersonaHash: createHash("sha256")
          .update("persona-v2:" + personaId)
          .digest("hex"),
        close: async () => undefined,
        callTool: async () => {
          throw new Error("Unexpected call");
        },
      }),
    });
    expect((await post(path, report)).status).toBeGreaterThanOrEqual(400);
    vi.stubEnv("PERSONA_V2_TEST_DATABASE_URL", url);
    vi.stubEnv("PERSONA_AI_EVAL_ENABLED", "true");
    vi.stubEnv("PERSONA_AI_SAVE_REPORT", "true");
    vi.stubEnv("PERSONA_AI_RUN_ID", randomUUID());
    vi.stubEnv("PERSONA_AI_CASE_REVISION", "1");
    vi.stubEnv("PERSONA_AI_PERSONA_ID", otherId);
    await expect(saveOperatorReport(report, manifest)).rejects.toThrow();
    vi.stubEnv("PERSONA_AI_PERSONA_ID", personaId);
    vi.stubEnv("PERSONA_AI_CASE_REVISION", "2");
    await expect(saveOperatorReport(report, manifest)).rejects.toThrow();
    vi.stubEnv("PERSONA_AI_CASE_REVISION", "1");
    vi.stubEnv("PERSONA_V2_TEST_DATABASE_URL", new URL("?host=localhost", url).href);
    await expect(saveOperatorReport(report, manifest)).rejects.toThrow("Local fixture required");
    vi.stubEnv("PERSONA_V2_TEST_DATABASE_URL", url.replace("127.0.0.1", "localhost"));
    await saveOperatorReport(report, manifest);
    await expect(saveOperatorReport(report, manifest)).rejects.toThrow();
    const view = await get(path).expect(200);
    expect(view.headers["cache-control"]).toBe("no-store");
    expect(view.body).toMatchObject({
      personaId,
      current: { attempts: 3, qualityMeasured: false, accepted: false },
      previous: null,
      comparison: null,
    });
    expect(JSON.stringify(view.body)).not.toMatch(
      /privad|fixture|dataset|model|criterion|question|outcomes|comparisonKey/i,
    );
    expect((await get(path.replace(personaId, otherId))).body.current).toBeNull();
    await db.query("UPDATE persona SET ativa=false WHERE id=$1", [personaId]);
    await get(cases).expect(403);
    await get(path).expect(403);
    await expect(saveOperatorReport(report, manifest)).rejects.toThrow();
    await runtime.close();
    runtime = await start();
    await request(runtime.app).get("/ready").expect(200);
  } finally {
    vi.unstubAllEnvs();
    await runtime?.close();
    await db.end();
    if (created) await admin.query('DROP DATABASE "' + name + '"');
    await admin.end();
  }
}, 45000);
