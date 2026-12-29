import { randomUUID } from "node:crypto";
import { PostgresPersonaEphemeralWorker } from "../../src/infrastructure/persistence/persona-v2/ephemeral-worker.js";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { testConfig } from "../../src/config/env.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { composePersonaV2 } from "../../src/composition/compose-persona-v2.js";
import { INTERACTION_ERROR_REPORTS_PER_HOUR } from "../../src/domain/persona-v2/interaction-error-report.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import { parseMcpPayload } from "../helpers/mcp-rpc.js";
import { dropPersonaFixtureDatabase } from "../helpers/persona-fixture-cleanup.js";

const base = new URL(personaV2TestDatabaseUrl());
const adminUrl = new URL(base);
adminUrl.pathname = "/postgres";
const name = `interaction_error_${randomUUID().replaceAll("-", "")}_test`;
base.pathname = `/${name}`;
const adminDb = new pg.Pool({ connectionString: adminUrl.toString() });
const db = new pg.Pool({ connectionString: base.toString() });
let runtime: Awaited<ReturnType<typeof composePersonaV2>>;
let clientId = "interaction-owner-a";
let cookie = "";
let csrf = "";
let personaId = "";
let otherPersonaId = "";
const empty = { sourceIds: [], skills: [], externalOperationIds: [], administrative: [] };
const grantedSkill = "11111111-1111-4111-8111-111111111111";

const post = (path: string, body: object, auth = { cookie, csrf }) =>
  request(runtime.app)
    .post(path)
    .set("Host", "127.0.0.1:3333")
    .set("Origin", "http://127.0.0.1:3333")
    .set("Cookie", auth.cookie)
    .set("X-CSRF-Token", auth.csrf)
    .send(body);
const get = (path: string, auth = { cookie, csrf }) =>
  request(runtime.app)
    .get(path)
    .set("Host", "127.0.0.1:3333")
    .set("Origin", "http://127.0.0.1:3333")
    .set("Cookie", auth.cookie)
    .set("X-CSRF-Token", auth.csrf);
const call = async (token: string | undefined, args: object, name = "reportar_erro_interacao") => {
  const response = await request(runtime.app)
    .post("/mcp")
    .set("Host", "127.0.0.1:3333")
    .set("Accept", "application/json, text/event-stream")
    .set(token ? { Authorization: `Bearer ${token}` } : {})
    .send({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "tools/call",
      params: { name, arguments: args },
    });
  if (!token) return { status: response.status, denied: true, value: parseMcpPayload(response) };
  const payload = parseMcpPayload(response);
  if (payload.error) return { status: response.status, denied: true, value: payload.error };
  const result = payload.result as { isError?: boolean; content?: { text: string }[] };
  return {
    status: response.status,
    denied: result.isError === true,
    value: result.content?.[0]
      ? (JSON.parse(result.content[0].text) as Record<string, unknown>)
      : result,
  };
};
const reportIdOf = (value: unknown): string => {
  if (
    !value ||
    typeof value !== "object" ||
    !("reportId" in value) ||
    typeof value.reportId !== "string"
  ) {
    throw new Error("Relato sem reportId.");
  }
  return value.reportId;
};
const report = (supportId: string, question = "Qual o total de pedidos sintéticos?") => ({
  question,
  category: "consulta",
  skillId: grantedSkill,
  error: {
    code: "AUTHORIZATION_DENIED",
    message: "Concessão indisponível para esta consulta.",
    supportId,
    source: "mcp",
    tool: "consultar_dados",
  },
  execution: {
    summary: "Li a skill e a consulta foi recusada.",
    steps: [
      { tool: "obter_skill", outcome: "sucesso", note: "Li a skill concedida." },
      { tool: "consultar_dados", outcome: "erro", note: "A consulta foi recusada." },
    ],
  },
});

beforeAll(async () => {
  await adminDb.query(`CREATE DATABASE "${name}"`);
  await applyPersonaMigrations(base.toString());
  runtime = await composePersonaV2(testConfig({ DATABASE_URL: base.toString() }), {
    ownerAuth: {
      hubOrigin: "http://hub.fixture.test",
      login: async () => ({ accessToken: clientId }),
      profile: async (accessToken) => ({ clientId: accessToken, active: true }),
    },
  });
  const login = async () => {
    const response = await request(runtime.app)
      .post("/api/admin/login")
      .set("Host", "127.0.0.1:3333")
      .set("Origin", "http://127.0.0.1:3333")
      .send({ email: "owner@fixture.test", password: "fixture-password" })
      .expect(200);
    return {
      cookie: (response.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!,
      csrf: response.body.csrfToken as string,
    };
  };
  ({ cookie, csrf } = await login());
  personaId = (
    await post("/api/admin/personas", {
      name: "Relatos",
      specialty: "Teste",
      instructions: "Usar somente fatos publicados",
    }).expect(201)
  ).body.persona.id;
  await db.query(
    "INSERT INTO skill_v2(id,persona_id,slug,tipo,nome,rascunho) VALUES($1,$2,'fixture','consulta','Fixture','{}')",
    [grantedSkill, personaId],
  );
  otherPersonaId = (
    await post("/api/admin/personas", {
      name: "Outra persona",
      specialty: "Teste",
      instructions: "Sem relatos",
    }).expect(201)
  ).body.persona.id;
});
afterAll(async () => {
  try {
    await runtime?.close();
    await db.end();
    // pool.end() can resolve before PostgreSQL observes the socket closing.
    // Wait for graceful disconnect; never turn that race into a forced 57P01.
    await dropPersonaFixtureDatabase(adminDb, name);
  } finally {
    await adminDb.end();
  }
});

const expireText = async (id: string) => {
  const retention = await db.query(
    `SELECT t.expires_at = r.created_at + interval '24 hours' AS correct
     FROM interaction_error_report_v2 r JOIN interaction_error_text_v2 t USING(id) WHERE r.id=$1`,
    [id],
  );
  expect(retention.rows).toEqual([{ correct: true }]);
  // Age the immutable payload in this isolated fixture, leaving the report intact.
  await db.query(
    `WITH removed AS (DELETE FROM interaction_error_text_v2 WHERE id=$1 RETURNING *)
    INSERT INTO interaction_error_text_v2 SELECT id,question,category_detail,error_message,execution,
    clock_timestamp()-interval '1 second' FROM removed`,
    [id],
  );
};

const purgeExpiredText = async (id: string) => {
  const worker = new PostgresPersonaEphemeralWorker(db);
  const now = new Date();
  const owner = randomUUID();
  expect(await worker.claim(owner, now, new Date(now.getTime() + 10000))).toBe(true);
  try {
    expect((await worker.process(owner, now)).interactionTexts).toBe(1);
  } finally {
    await worker.release(owner);
  }
  expect(
    (await db.query("SELECT id FROM interaction_error_text_v2 WHERE id=$1", [id])).rowCount,
  ).toBe(0);
};

it("grava o relato completo, não o atualiza e limita a persona dona", async () => {
  const issued = await post(`/api/admin/personas/${personaId}/tokens`, {
    name: "Consumidor",
    expiresAt: null,
    permissions: {
      ...empty,
      skills: [
        {
          skillId: grantedSkill,
          capabilities: ["fixture"],
          effects: ["select"],
          requireHumanApproval: false,
        },
      ],
    },
    delegation: empty,
  }).expect(201);
  const token = issued.body.bearer as string;
  const supportId = randomUUID();
  const input = report(supportId, "Pergunta original do cliente");
  const created = await call(token, {
    ...input,
    error: {
      ...input.error,
      code: "COLUNA_FORA_DO_ESCOPO",
      source: "sql",
      stage: "validar_escopo",
    },
  });
  expect(created.denied, JSON.stringify(created.value)).toBe(false);
  expect(created.value).toMatchObject({
    trainingChanged: false,
    authorityChanged: false,
    retryAuthorized: false,
  });
  const replay = await call(token, report(supportId, "Pergunta alterada que não pode substituir"));
  expect(replay.value).toMatchObject({ reportId: reportIdOf(created.value) });
  const foreignSkill = await call(token, {
    ...report(randomUUID()),
    skillId: "33333333-3333-4333-8333-333333333333",
  });
  expect(foreignSkill.denied).toBe(true);
  expect(foreignSkill.value).toMatchObject({
    error: { code: "AUTHORIZATION_DENIED" },
  });
  const protocol = await call(token, {
    question: "A conexão caiu antes de qualquer tool.",
    category: "protocolo",
    error: {
      code: "CAPABILITY_UNAVAILABLE",
      message: "Serviço indisponível.",
      stage: "protocol",
      source: "mcp",
    },
    execution: { summary: "Nenhuma tool chegou a executar.", steps: [] },
  });
  expect(protocol.denied, JSON.stringify(protocol.value)).toBe(false);
  const malformed = await call(token, {
    ...input,
    error: { ...input.error, stage: "sensitive-invalid-stage" },
  });
  expect(malformed.denied).toBe(true);
  expect(malformed.value).toMatchObject({ error: { rejectedField: "error.stage" } });
  expect(JSON.stringify(malformed.value)).not.toContain("sensitive-invalid-stage");
  const secret = await call(token, {
    ...report(randomUUID()),
    question: "password=segredo-colado",
  });
  expect(secret.denied).toBe(true);
  for (const pasted of ['{"password":"synthetic123"}', "refresh_token=synthetic123"]) {
    expect((await call(token, { ...report(randomUUID()), question: pasted })).denied).toBe(true);
  }
  const listed = await get(`/api/admin/personas/${personaId}/erros-interacao`).expect(200);
  const items = listed.body.items as { question: string; skillId?: string; category: string }[];
  expect(items.map((item) => item.question)).toEqual([
    "A conexão caiu antes de qualquer tool.",
    "Pergunta original do cliente",
  ]);
  expect(items[1]).toMatchObject({ skillId: grantedSkill, category: "consulta" });
  const other = await get(`/api/admin/personas/${otherPersonaId}/erros-interacao`).expect(200);
  expect(other.body.items).toEqual([]);
  const id = reportIdOf(created.value);
  await expireText(id);
  const page = (await get(`/api/admin/personas/${personaId}/erros-interacao`).expect(200)).body as {
    items: { id: string; error: object }[];
  };
  const expired = page.items.find((item) => item.id === id);
  expect(expired).toBeDefined();
  const filtered = await get(
    `/api/admin/personas/${personaId}/erros-interacao?supportId=${supportId}`,
  ).expect(200);
  expect(filtered.body.items).toEqual([expired]);
  const route = `/api/admin/personas/${personaId}/erros-interacao`;
  const byReport = await get(`${route}?reportId=${id}`).expect(200);
  expect(byReport.body).toEqual({ items: [expired], nextCursor: null });
  expect(byReport.headers["cache-control"]).toContain("no-store");
  const mismatch = await get(`${route}?reportId=${id}&supportId=${randomUUID()}`).expect(200);
  expect(mismatch.body.items).toEqual([]);
  await get(`${route}?beforeId=${reportIdOf(protocol.value)}&supportId=${supportId}`).expect(403);
  const foreign = await get(
    `/api/admin/personas/${otherPersonaId}/erros-interacao?reportId=${id}`,
  ).expect(200);
  expect(foreign.body.items).toEqual([]);
  const isolated = await get(
    `/api/admin/personas/${otherPersonaId}/erros-interacao?supportId=${supportId}`,
  ).expect(200);
  expect(isolated.body.items).toEqual([]);
  expect(expired).toMatchObject({
    textExpired: true,
    error: { supportId, stage: "validar_escopo" },
  });
  expect(expired).not.toHaveProperty("question");
  expect(expired).not.toHaveProperty("execution");
  expect(expired?.error).not.toHaveProperty("message");
  await purgeExpiredText(id);
  expect((await call(token, report(supportId))).value).toMatchObject({ reportId: id });
  clientId = "interaction-owner-b";
  const outsider = await request(runtime.app)
    .post("/api/admin/login")
    .set("Host", "127.0.0.1:3333")
    .set("Origin", "http://127.0.0.1:3333")
    .send({ email: "other@fixture.test", password: "fixture-password" })
    .expect(200);
  const outsiderAuth = {
    cookie: (outsider.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!,
    csrf: outsider.body.csrfToken as string,
  };
  await get(`/api/admin/personas/${personaId}/erros-interacao`, outsiderAuth).expect(403);
  const audits = await db.query(
    "SELECT count(*)::int AS n FROM audit_v2 WHERE persona_id=$1 AND evento='interaction_error.reported'",
    [personaId],
  );
  expect(audits.rows[0].n).toBe(2);
  await expect(
    db.query("UPDATE interaction_error_report_v2 SET error_code='ALTERADO' WHERE persona_id=$1", [
      personaId,
    ]),
  ).rejects.toThrow(/immutable/i);
  const anonymous = await call(undefined, report(randomUUID()));
  expect(anonymous.status).toBeGreaterThanOrEqual(200);
  expect(
    (await db.query("SELECT count(*)::int AS n FROM interaction_error_report_v2")).rows[0].n,
  ).toBe(2);
  const invalid = await request(runtime.app)
    .post("/mcp")
    .set("Host", "127.0.0.1:3333")
    .set("Authorization", "Bearer invalid")
    .set("Accept", "application/json, text/event-stream")
    .send({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "reportar_erro_interacao", arguments: report(randomUUID()) },
    });
  expect(invalid.status).toBe(401);
}, 60_000);

it("compartilha cota de relatos e lacunas e recupera a confirmação perdida na cota cheia", async () => {
  const issued = await post(`/api/admin/personas/${personaId}/tokens`, {
    name: "Cota",
    expiresAt: null,
    permissions: empty,
    delegation: empty,
  }).expect(201);
  const token = issued.body.bearer as string;
  const first = randomUUID();
  const created = await call(token, { ...report(first), skillId: undefined });
  expect(created.denied, JSON.stringify(created.value)).toBe(false);
  for (let index = 1; index < INTERACTION_ERROR_REPORTS_PER_HOUR - 1; index += 1) {
    const next = await call(token, { ...report(randomUUID()), skillId: undefined });
    expect(next.denied, JSON.stringify(next.value)).toBe(false);
  }
  const tool = "solicitar_melhoria_treinamento";
  const gap = {
    requestId: randomUUID(),
    intent: "Calcular margem por loja",
    gap: "metrica",
    missing: "A métrica de margem por loja não está disponível.",
    acceptance: "Com venda de dez e custo de seis, a margem é quatro.",
  };
  expect((await call(token, {}, "listar_skills")).value).toEqual([]);
  expect((await call(token, { pergunta: "margem" }, "buscar_contexto")).value).toMatchObject({
    matches: [],
  });
  // Discard the original receipt to simulate lost confirmation after commit.
  await call(token, gap, tool);
  const stored = await db.query<{ id: string }>(
    "SELECT id FROM interaction_error_report_v2 WHERE token_id=$1 AND training_request_id=$2",
    [issued.body.tokenId, gap.requestId],
  );
  expect(stored.rowCount).toBe(1);
  for (const blocked of [
    await call(token, { ...report(randomUUID()), skillId: undefined }),
    await call(token, { ...gap, requestId: randomUUID() }, tool),
  ]) {
    expect(blocked.denied).toBe(true);
    expect(blocked.value).toMatchObject({ error: { code: "BUDGET_EXCEEDED" } });
  }
  // Explicit reconciliation with the original token and requestId.
  const id = stored.rows[0]!.id;
  const recovered = await call(token, gap, tool);
  expect(recovered.value).toEqual({
    reportId: id,
    retryAuthorized: false,
    trainingChanged: false,
    authorityChanged: false,
  });
  const page = await get(
    `/api/admin/personas/${personaId}/erros-interacao?kind=training_request&reportId=${id}`,
  ).expect(200);
  expect(page.body.items).toMatchObject([{ id, trainingRequest: { intent: gap.intent } }]);
  expect(page.body.items[0]).not.toHaveProperty("sourceReportId");
  expect(page.body.items[0].error).not.toHaveProperty("supportId");
  const count = await db.query("SELECT id FROM interaction_error_report_v2 WHERE token_id=$1", [
    issued.body.tokenId,
  ]);
  expect(count.rowCount).toBe(INTERACTION_ERROR_REPORTS_PER_HOUR);
  const replay = await call(token, { ...report(first, "não substitui"), skillId: undefined });
  expect(replay.denied, JSON.stringify(replay.value)).toBe(false);
  expect(replay.value).toMatchObject({ reportId: reportIdOf(created.value) });
}, 60_000);

it("encaminha lacuna sem skill, separa relatos e protege a triagem", async () => {
  const issued = await post(`/api/admin/personas/${personaId}/tokens`, {
    name: "Triagem",
    expiresAt: null,
    permissions: empty,
    delegation: empty,
  }).expect(201);
  const token = issued.body.bearer as string;
  const tool = "solicitar_melhoria_treinamento";
  const sourceSupportId = randomUUID();
  const source = await call(token, { ...report(sourceSupportId), skillId: undefined });
  const sourceReportId = reportIdOf(source.value);
  const input = {
    requestId: randomUUID(),
    sourceSupportId,
    intent: "Comparar vendas líquidas",
    gap: "regra",
    missing: "Definição de devolução",
    acceptance: "Descontar uma devolução uma única vez.",
  };
  expect((await call(token, { ...input, missing: "password=segredo-fixture" }, tool)).denied).toBe(
    true,
  );
  expect((await call(token, { ...input, skillId: randomUUID() }, tool)).denied).toBe(true);
  const [result, duplicate] = await Promise.all([
    call(token, input, tool),
    call(token, input, tool),
  ]);
  expect(duplicate.value).toEqual(result.value);
  expect(result.value).toMatchObject({ trainingChanged: false, authorityChanged: false });
  const id = reportIdOf(result.value);
  const path = `/api/admin/personas/${personaId}/erros-interacao?reportId=${id}`;
  const page = await get(path + "&kind=training_request").expect(200);
  expect(page.body.items).toMatchObject([
    {
      id,
      sourceReportId,
      trainingGap: "regra",
      trainingRequest: {
        intent: input.intent,
        missing: input.missing,
        acceptance: input.acceptance,
      },
      question: input.intent,
      error: { code: "TRAINING_REQUEST", message: input.missing },
      execution: { summary: input.acceptance, steps: [] },
    },
  ]);
  expect((await get(path + "&kind=interaction_error").expect(200)).body.items).toEqual([]);
  expect(
    (
      await get(
        `/api/admin/personas/${otherPersonaId}/erros-interacao?kind=training_request&reportId=${id}`,
      ).expect(200)
    ).body.items,
  ).toEqual([]);
  await expireText(id);
  const expired = (await get(path).expect(200)).body.items[0];
  expect(expired).toMatchObject({ id, sourceReportId, trainingGap: "regra", textExpired: true });
  expect(expired).not.toHaveProperty("trainingRequest");
  expect(expired).not.toHaveProperty("question");
  expect(expired).not.toHaveProperty("execution");
  expect(expired.error).not.toHaveProperty("message");
  await purgeExpiredText(id);
  const replay = await call(token, { ...input, acceptance: "Outro critério." }, tool);
  expect(replay.value).toEqual(result.value);
  const afterCleanup = await get(path).expect(200);
  expect(afterCleanup.body.items).toEqual([expired]);
  const audit = await db.query("SELECT * FROM audit_v2 WHERE persona_id=$1 AND token_id=$2", [
    personaId,
    issued.body.tokenId,
  ]);
  expect(audit.rows.filter((row) => row.evento === "training_request.created")).toHaveLength(1);
  for (const text of [input.intent, input.missing, input.acceptance, "Outro critério."])
    expect(JSON.stringify(audit.rows)).not.toContain(text);
  const otherToken = await post(`/api/admin/personas/${personaId}/tokens`, {
    name: "Outra triagem",
    expiresAt: null,
    permissions: empty,
    delegation: empty,
  }).expect(201);
  const foreign = await call(otherToken.body.bearer, input, tool);
  const unknown = await call(
    otherToken.body.bearer,
    { ...input, sourceSupportId: randomUUID() },
    tool,
  );
  for (const refused of [foreign, unknown])
    expect(refused.value).toMatchObject({
      error: { code: "AUTHORIZATION_DENIED", message: "Relato de origem indisponível." },
    });
  const separate = await call(
    otherToken.body.bearer,
    { ...input, sourceSupportId: undefined },
    tool,
  );
  expect(reportIdOf(separate.value)).not.toBe(id);
});
