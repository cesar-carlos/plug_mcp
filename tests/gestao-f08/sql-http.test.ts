import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createGestaoF08App,
  gestaoF08MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f08.js";
import { GESTAO_F08_ORIGIN, GESTAO_F08_PORTS } from "../helpers/gestao-f08/resources.js";
import { GestaoF08PinHub } from "../helpers/gestao-f08/pin-hub.js";

const auth = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
const fp = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

describe("F08 SQL HTTP isolado (V10 / V16 / V20 / R015–R022)", () => {
  let hub: GestaoF08PinHub;
  let app: ReturnType<typeof createGestaoF08App>["app"];
  let sql: ReturnType<typeof createGestaoF08App>["sql"];
  let token: string;
  let subjectId: string;
  let agentId: string;
  let sourceId: string;
  let publicationId: string;

  beforeEach(() => {
    hub = new GestaoF08PinHub();
    ({ app, sql } = createGestaoF08App({ publicBaseUrl: GESTAO_F08_ORIGIN, hub }));
    const client = hub.seedClient();
    token = client.accessToken;
    subjectId = client.subjectId;
    agentId = client.agentId;
    sourceId = client.sourceId;
    publicationId = hub.seedReadPublication({ agentId, sourceId }).publicationId;
  });

  it("R015 inspects only granted resources and never auto-adopts", async () => {
    const inspected = await request(app)
      .post("/api/gestao/sql/inspecionar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId });
    expect(inspected.status).toBe(200);
    expect(inspected.body.method).toBe("sql.describeSchema");
    expect(inspected.body.adopted).toBe(false);
    expect(inspected.body.coverage).toBe("granted_scope");
    expect(inspected.body.resources).toEqual(["vendas", "clientes"]);
    expect(inspected.body.resources).not.toContain("folha_privada");
  });

  it("R018 executes a published query and refuses free SQL", async () => {
    const ok = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: { inicio: "2026-01-01" } });
    expect(ok.status).toBe(200);
    expect(ok.body.method).toBe("sql.execute");
    expect(ok.body.retry).toBe(false);
    expect(ok.body.realEngineCertified).toBe(false);
    expect(typeof ok.body.executionId).toBe("string");

    const free = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: {}, sql: "select * from vendas" });
    expect(free.status).toBe(400);
    expect(free.body.error.code).toBe("GESTAO_VALIDATION");
    expect(free.body.error.retry).toBe(false);
  });

  it("R018 refuses unpublished params and lost policy", async () => {
    const extra = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: { secreto: "1" } });
    expect(extra.status).toBe(403);

    hub.revokePolicy(sourceId);
    const lost = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: {} });
    expect(lost.status).toBe(403);
    expect(lost.body.error.retry).toBe(false);
  });

  it("R018 reports truncation without certifying completeness", async () => {
    hub.executeOutcome = { rows: 30, truncated: true, executionId: "t", outcomeUnknown: false };
    const truncated = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: {} });
    expect(truncated.status).toBe(200);
    expect(truncated.body.truncated).toBe(true);
    expect(truncated.body.complete).toBe(false);
  });

  it("R018 does not retry an uncertain execute", async () => {
    hub.executeOutcome = { rows: 0, truncated: false, executionId: "u", outcomeUnknown: true };
    const unknown = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: {} });
    expect(unknown.status).toBe(503);
    expect(unknown.body.error.code).toBe("GESTAO_OUTCOME_UNKNOWN");
    expect(unknown.body.error.retry).toBe(false);
  });

  it("R016 refuses bulk insert without atomicity and does not send", async () => {
    const refused = await request(app)
      .post("/api/gestao/sql/importar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, attemptId: randomUUID() });
    expect(refused.status).toBe(503);
    expect(refused.body.sent).toBe(false);
    expect(refused.body.retry).toBe(false);
    expect(refused.body.extension.id).toBe("f08.bulkInsert.atomicity.v1");
    expect(refused.body.extension.available).toBe(false);
  });

  it("R016 does not retry after a recorded partial write", async () => {
    const attemptId = randomUUID();
    sql.markPartialImportForTest(attemptId);
    const retry = await request(app)
      .post("/api/gestao/sql/importar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, attemptId });
    expect(retry.status).toBe(503);
    expect(retry.body.error.code).toBe("GESTAO_OUTCOME_UNKNOWN");
    expect(retry.body.error.retry).toBe(false);
  });

  it("R017 cancels with the original credential (V10)", async () => {
    const executed = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: {} });
    expect(executed.status).toBe(200);
    const cancelled = await request(app)
      .post("/api/gestao/sql/cancelar")
      .set(auth(token))
      .send({ agentId, executionId: executed.body.executionId });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.method).toBe("sql.cancel");
    expect(cancelled.body.requested).toBe(true);
    expect(cancelled.body.retry).toBe(false);
  });

  it("R017 refuses cancel after credential rotation", async () => {
    const executed = await request(app)
      .post("/api/gestao/sql/consultar")
      .set(auth(token))
      .send({ agentId, sourceId, publicationId, params: {} });
    hub.rotateCredential(token, sourceId);
    const cancelled = await request(app)
      .post("/api/gestao/sql/cancelar")
      .set(auth(token))
      .send({ agentId, executionId: executed.body.executionId });
    expect(cancelled.status).toBe(403);
    expect(cancelled.body.error.retry).toBe(false);
  });

  it("R019 accepts a read-only published batch and refuses mixed writes", async () => {
    const second = hub.seedReadPublication({ agentId, sourceId }).publicationId;
    const preview = await request(app)
      .post("/api/gestao/sql/lote/previa")
      .set(auth(token))
      .send({ agentId, sourceId, publicationIds: [publicationId, second] });
    expect(preview.status).toBe(200);
    const confirmed = await request(app)
      .post("/api/gestao/sql/lote")
      .set(auth(token))
      .send({ reviewId: preview.body.reviewId, publicationIds: [publicationId, second] });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.batchKind).toBe("read_only");
    expect(confirmed.body.sent).toBe(true);
    expect(confirmed.body.retry).toBe(false);

    const write = hub.seedWritePublication({ agentId, sourceId }).publicationId;
    const mixed = await request(app)
      .post("/api/gestao/sql/lote/previa")
      .set(auth(token))
      .send({ agentId, sourceId, publicationIds: [publicationId, write] });
    expect(mixed.status).toBe(503);
    expect(mixed.body.error.retry).toBe(false);
  });

  it("R019 refuses order change after approval", async () => {
    const second = hub.seedReadPublication({ agentId, sourceId }).publicationId;
    const preview = await request(app)
      .post("/api/gestao/sql/lote/previa")
      .set(auth(token))
      .send({ agentId, sourceId, publicationIds: [publicationId, second] });
    const changed = await request(app)
      .post("/api/gestao/sql/lote")
      .set(auth(token))
      .send({ reviewId: preview.body.reviewId, publicationIds: [second, publicationId] });
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe("GESTAO_VERSION_CONFLICT");
  });

  it("R019 stops remaining items when authorization is lost between them", async () => {
    const second = hub.seedReadPublication({ agentId, sourceId }).publicationId;
    hub.revokeAfterBatchItems = 1;
    const preview = await request(app)
      .post("/api/gestao/sql/lote/previa")
      .set(auth(token))
      .send({ agentId, sourceId, publicationIds: [publicationId, second] });
    const confirmed = await request(app)
      .post("/api/gestao/sql/lote")
      .set(auth(token))
      .send({ reviewId: preview.body.reviewId, publicationIds: [publicationId, second] });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.items).toHaveLength(2);
    expect(confirmed.body.items[0]?.sent).toBe(true);
    expect(confirmed.body.items[1]?.sent).toBe(false);
    expect(confirmed.body.items[1]?.error).toBe("GESTAO_FORBIDDEN");
    expect(confirmed.body.retry).toBe(false);
  });

  it("R020 não envia operação ausente nem troca aprovação, agente, fonte ou fingerprint", async () => {
    const seeded = hub.seedApprovedOperation({
      consumerId: subjectId,
      agentId,
      sourceId,
      fingerprint: fp("approved"),
    });
    const dispatch = vi.spyOn(hub, "operationExecute");
    const body = {
      agentId,
      sourceId,
      operationId: seeded.operationId,
      approvalId: seeded.approvalId,
      fingerprint: seeded.fingerprint,
    };
    const post = (changes: Partial<typeof body>) =>
      request(app)
        .post("/api/gestao/sql/operacao/executar")
        .set(auth(token))
        .send({ ...body, ...changes });
    for (const changes of [
      { operationId: randomUUID() },
      { approvalId: randomUUID() },
      { agentId: randomUUID() },
      { sourceId: randomUUID() },
      { fingerprint: fp("wrong") },
    ]) {
      await post(changes).expect(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
    await post({}).expect(200);
    await post({ approvalId: randomUUID() }).expect(403);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("R020 executes an approved operation once and does not re-send", async () => {
    const fingerprint = fp("op-1");
    const seeded = hub.seedApprovedOperation({
      agentId,
      consumerId: subjectId,
      sourceId,
      fingerprint,
    });
    const first = await request(app)
      .post("/api/gestao/sql/operacao/executar")
      .set(auth(token))
      .send({
        agentId,
        sourceId,
        operationId: seeded.operationId,
        fingerprint,
        approvalId: seeded.approvalId,
      });
    expect(first.status).toBe(200);
    expect(first.body.method).toBe("sql.operation.execute");
    expect(first.body.reexecuted).toBe(false);
    expect(first.body.retry).toBe(false);

    hub.operationExecuteState = "executando";
    const second = await request(app)
      .post("/api/gestao/sql/operacao/executar")
      .set(auth(token))
      .send({
        agentId,
        sourceId,
        operationId: seeded.operationId,
        fingerprint,
        approvalId: seeded.approvalId,
      });
    expect(second.status).toBe(200);
    expect(second.body.state).toBe("concluida");
    expect(second.body.reexecuted).toBe(false);
  });

  it("R020 does not re-execute an unknown outcome", async () => {
    hub.operationExecuteState = "resultado_desconhecido";
    const fingerprint = fp("op-unknown");
    const seeded = hub.seedApprovedOperation({
      agentId,
      consumerId: subjectId,
      sourceId,
      fingerprint,
    });
    const first = await request(app)
      .post("/api/gestao/sql/operacao/executar")
      .set(auth(token))
      .send({
        agentId,
        sourceId,
        operationId: seeded.operationId,
        fingerprint,
        approvalId: seeded.approvalId,
      });
    expect(first.status).toBe(503);
    expect(first.body.error.code).toBe("GESTAO_OUTCOME_UNKNOWN");

    const again = await request(app)
      .post("/api/gestao/sql/operacao/executar")
      .set(auth(token))
      .send({
        agentId,
        sourceId,
        operationId: seeded.operationId,
        fingerprint,
        approvalId: seeded.approvalId,
      });
    expect(again.status).toBe(200);
    expect(again.body.state).toBe("resultado_desconhecido");
    expect(again.body.reexecuted).toBe(false);
  });

  it("R021 restricts the journal including unknown outcome", async () => {
    const fingerprint = fp("op-get");
    const seeded = hub.seedApprovedOperation({
      agentId,
      consumerId: subjectId,
      sourceId,
      fingerprint,
      state: "resultado_desconhecido",
    });
    const own = await request(app)
      .post("/api/gestao/sql/operacao/comprovante")
      .set(auth(token))
      .send({ operationId: seeded.operationId, fingerprint });
    expect(own.status).toBe(200);
    expect(own.body.state).toBe("resultado_desconhecido");
    expect(own.body.retry).toBe(false);

    const other = hub.seedClient();
    const foreign = await request(app)
      .post("/api/gestao/sql/operacao/comprovante")
      .set(auth(other.accessToken))
      .send({ operationId: seeded.operationId, fingerprint });
    expect(foreign.status).toBe(403);
  });

  it("R022 requests cancel without claiming rollback or re-execution", async () => {
    const fingerprint = fp("op-cancel");
    const seeded = hub.seedApprovedOperation({
      agentId,
      consumerId: subjectId,
      sourceId,
      fingerprint,
      state: "executando",
    });
    const cancelled = await request(app)
      .post("/api/gestao/sql/operacao/cancelar")
      .set(auth(token))
      .send({ operationId: seeded.operationId, fingerprint });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.method).toBe("sql.operation.cancel");
    expect(cancelled.body.requested).toBe(true);
    expect(cancelled.body.rollbackConfirmed).toBe(false);
    expect(cancelled.body.reexecuted).toBe(false);
    expect(cancelled.body.state).toBe("cancelamento_solicitado");
  });

  it("does not mount /management/*, /mcp/gestao or assume F04/F07", async () => {
    const health = await request(app).get("/api/f08/health");
    expect(health.status).toBe(200);
    expect(health.body.port).toBe(GESTAO_F08_PORTS.mcp);
    expect(health.body.managementRoutesMounted).toBe(false);
    expect(health.body.mcpGestaoMounted).toBe(false);
    expect(health.body.f07Assumed).toBe(false);
    expect(health.body.f04LiveSocket).toBe(false);
    expect(health.body.h066Closed).toBe(false);
    expect(health.body.realEngineCertified).toBe(false);
    expect(gestaoF08MountsManagementRoutes(app)).toBe(false);
    expect(hub.f04LiveSocket).toBe(false);
    expect(hub.f07Actions).toBe(false);
    expect(hub.realEngineCertified).toBe(false);
    const missing = await request(app).get("/api/v1/management/agents").set(auth(token));
    expect(missing.status).toBe(404);
    const compose = readFileSync(resolve("src/composition/compose-gestao-f08.ts"), "utf8");
    const domain = readFileSync(resolve("src/domain/persona-v2/gestao/sql.ts"), "utf8");
    expect(compose).toContain("port: GESTAO_F08_PORT");
    expect(domain).toContain("GESTAO_F08_PORT = 5368");
  });

  it.skip("V20 real PostgreSQL/MSSQL/SQL Anywhere engine (no private fixture; skip ≠ pass)", () => {
    expect(process.env.GESTAO_F08_REAL_ENGINE).toBe("1");
    expect.fail("real engines are not available in this worktree");
  });

  it.skip("V16 live F04 agent socket (not assumed; skip ≠ pass)", () => {
    expect(process.env.GESTAO_F08_LIVE_SOCKET).toBe("1");
    expect.fail("F04 live socket is not assumed in this worktree");
  });
});
