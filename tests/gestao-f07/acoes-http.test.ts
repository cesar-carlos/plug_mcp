import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createGestaoF07App,
  gestaoF07MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f07.js";
import {
  GESTAO_F07_INPUT_BLOCK_BYTES,
  GESTAO_F07_LONG_WAIT_MS,
} from "../../src/domain/persona-v2/gestao/acoes.js";
import { GESTAO_F07_ORIGIN, GESTAO_F07_PORTS } from "../helpers/gestao-f07/resources.js";
import { GestaoF07PinHub } from "../helpers/gestao-f07/pin-hub.js";

const auth = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

describe("F07 ações HTTP isolado (H066 R003–R012 / V09 / V16 / V19)", () => {
  let hub: GestaoF07PinHub;
  let nowMs: number;
  let app: ReturnType<typeof createGestaoF07App>["app"];
  let agentId: string;

  beforeEach(() => {
    hub = new GestaoF07PinHub();
    nowMs = Date.parse("2026-12-22T20:00:00.000Z");
    ({ app } = createGestaoF07App({
      publicBaseUrl: GESTAO_F07_ORIGIN,
      hub,
      now: () => new Date(nowMs),
    }));
    agentId = randomUUID();
  });

  const discover = (token: string) =>
    request(app).post("/api/gestao/acoes/descobrir").set(auth(token)).send({ agentId });

  it("reuses rpc.discover and hides I/O plus F04/F08 methods when homologation is off", async () => {
    const client = hub.seedClient();
    const discovered = await discover(client.accessToken);
    expect(discovered.status).toBe(200);
    expect(discovered.body.kind).toBe("descoberta");
    expect(discovered.body.actionIoHomologation).toBe(false);
    expect(discovered.body.catalogVersion).toBeNull();
    expect(discovered.body.bilateralCatalog).toBe(false);
    expect(discovered.body.methods).toEqual([
      "rpc.discover",
      "agent.action.run",
      "agent.action.validateRun",
      "agent.action.cancel",
      "agent.action.getExecution",
    ]);
    expect(discovered.body.methods).not.toContain("agent.getHealth");
    expect(discovered.body.methods).not.toContain("agent.action.sendInput");
    expect(discovered.body.methods).not.toContain("sql.execute");

    const batch = await request(app)
      .post("/api/gestao/acoes/comandos")
      .set(auth(client.accessToken))
      .send({
        agentId,
        command: [
          { jsonrpc: "2.0", id: "h", method: "agent.getHealth", params: {} },
          { jsonrpc: "2.0", id: "s", method: "sql.execute", params: { sql: "select 1" } },
        ],
      });
    expect(batch.status).toBe(200);
    expect(batch.body.items[0].error.slice).toBe("F04");
    expect(batch.body.items[1].error.slice).toBe("F08");
    expect(hub.sentMethods.filter((method) => method === "agent.getHealth")).toHaveLength(0);
    expect(hub.sentMethods.filter((method) => method === "sql.execute")).toHaveLength(0);
  });

  it("requires discover on the live session before action methods", async () => {
    const client = hub.seedClient();
    const refused = await request(app)
      .post("/api/gestao/acoes/validar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "k1" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("GESTAO_CONTRACT_VERSION_MISSING");
  });

  it("R003 identity, unique effect and limit: source token, replay, missing action_id", async () => {
    const client = hub.seedClient();
    const source = hub.seedActor("source", client.clientId);
    await discover(client.accessToken);
    const sourceDenied = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(source.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "k1" });
    expect(sourceDenied.status).toBe(403);

    const missing = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, idempotency_key: "k1" });
    expect(missing.status).toBe(400);

    const first = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "intent-a" });
    expect(first.status).toBe(200);
    expect(first.body.kind).toBe("execucao");
    expect(first.body.executionProven).toBe(true);
    expect(first.body.consumerId).toBe(client.consumerId);

    const replay = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "intent-a" });
    expect(replay.status).toBe(200);
    expect(replay.body.executionId).toBe(first.body.executionId);
  });

  it("R004 validates capacity without starting or approving execution", async () => {
    const client = hub.seedClient();
    await discover(client.accessToken);
    const denied = await request(app)
      .post("/api/gestao/acoes/validar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-io-shell", idempotency_key: "v1" });
    expect(denied.status).toBe(403);

    const ok = await request(app)
      .post("/api/gestao/acoes/validar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "v1" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      kind: "validacao",
      valid: true,
      started: false,
      approved: false,
      ioRequested: false,
    });
    const follow = await request(app)
      .post("/api/gestao/acoes/acompanhar")
      .set(auth(client.accessToken))
      .send({ agentId, execution_id: randomUUID() });
    expect(follow.status).toBe(403);
  });

  it("R005 separates cancel request from confirmation and isolates consumers", async () => {
    const client = hub.seedClient();
    const other = hub.secondConsumer(client.clientId);
    await discover(client.accessToken);
    await discover(other.accessToken);
    const started = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "cancel-me" });
    const stolen = await request(app)
      .post("/api/gestao/acoes/cancelar")
      .set(auth(other.accessToken))
      .send({ agentId, execution_id: started.body.executionId });
    expect(stolen.status).toBe(403);

    hub.commandMode = "agent_offline";
    const requested = await request(app)
      .post("/api/gestao/acoes/cancelar")
      .set(auth(client.accessToken))
      .send({ agentId, execution_id: started.body.executionId });
    expect(requested.status).toBe(200);
    expect(requested.body.cancelRequested).toBe(true);
    expect(requested.body.cancelConfirmed).toBe(false);

    hub.commandMode = "ok";
    const confirmed = await request(app)
      .post("/api/gestao/acoes/cancelar")
      .set(auth(client.accessToken))
      .send({ agentId, execution_id: started.body.executionId });
    expect(confirmed.body.cancelConfirmed).toBe(true);
    expect(confirmed.body.status).toBe("cancelled");
  });

  it("R006 restricts execution id to origin and consumer without repeating the action", async () => {
    const client = hub.seedClient();
    const other = hub.secondConsumer(client.clientId);
    await discover(client.accessToken);
    await discover(other.accessToken);
    const started = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "watch" });
    const runsBefore = hub.sentMethods.filter((method) => method === "agent.action.run").length;
    const mine = await request(app)
      .post("/api/gestao/acoes/acompanhar")
      .set(auth(client.accessToken))
      .send({ agentId, execution_id: started.body.executionId });
    expect(mine.status).toBe(200);
    expect(mine.body.executionId).toBe(started.body.executionId);
    expect(hub.sentMethods.filter((method) => method === "agent.action.run")).toHaveLength(
      runsBefore,
    );
    const theirs = await request(app)
      .post("/api/gestao/acoes/acompanhar")
      .set(auth(other.accessToken))
      .send({ agentId, execution_id: started.body.executionId });
    expect(theirs.status).toBe(403);
  });

  it("R007–R010 refuse I/O when homologation is off and do not send the methods", async () => {
    const client = hub.seedClient();
    await discover(client.accessToken);
    const started = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "io-off" });
    const executionId = started.body.executionId as string;
    const oversized = "A".repeat(GESTAO_F07_INPUT_BLOCK_BYTES * 2 + 8);
    const routes = [
      [
        "/api/gestao/acoes/entrada",
        { execution_id: executionId, message_id: "m1", sequence: 0, data_base64: "QQ==" },
      ],
      [
        "/api/gestao/acoes/fechar-entrada",
        { execution_id: executionId, message_id: "m1", sequence: 0 },
      ],
      ["/api/gestao/acoes/estado-entrada", { execution_id: executionId, message_id: "m1" }],
      [
        "/api/gestao/acoes/saida",
        { execution_id: executionId, after_sequence: 0, max_bytes: GESTAO_F07_INPUT_BLOCK_BYTES },
      ],
    ] as const;
    for (const [path, body] of routes) {
      const refused = await request(app)
        .post(path)
        .set(auth(client.accessToken))
        .send({ agentId, ...body });
      expect(refused.status).toBe(503);
      expect(refused.body.error.code).toBe("GESTAO_UNAVAILABLE");
    }
    const tooBig = await request(app)
      .post("/api/gestao/acoes/entrada")
      .set(auth(client.accessToken))
      .send({
        agentId,
        execution_id: executionId,
        message_id: "m1",
        sequence: 0,
        data_base64: oversized,
      });
    expect(tooBig.status).toBe(413);
    expect(hub.sentMethods).not.toContain("agent.action.sendInput");
    expect(hub.sentMethods).not.toContain("agent.action.closeInput");
    expect(hub.sentMethods).not.toContain("agent.action.getInputStatus");
    expect(hub.sentMethods).not.toContain("agent.action.readIo");
  });

  it("R011 refuses catalog without bilateral announcement and does not infer I/O eligibility", async () => {
    const client = hub.seedClient();
    await discover(client.accessToken);
    const catalog = await request(app)
      .post("/api/gestao/acoes/catalogo")
      .set(auth(client.accessToken))
      .send({ agentId, page_size: 51 });
    expect(catalog.status).toBe(400);
    const refused = await request(app)
      .post("/api/gestao/acoes/catalogo")
      .set(auth(client.accessToken))
      .send({ agentId });
    expect(refused.status).toBe(503);
    expect(hub.sentMethods).not.toContain("agent.action.listAvailable");
  });

  it("R012 refuses findExecution when I/O homologation is off; absence never retries", async () => {
    const client = hub.seedClient();
    await discover(client.accessToken);
    const missing = await request(app)
      .post("/api/gestao/acoes/conciliar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "never-ran" });
    expect(missing.status).toBe(503);
    expect(hub.sentMethods).not.toContain("agent.action.findExecution");
  });

  it("two consumers of the same Client do not share output, input, history or cancel", async () => {
    hub.actionIoHomologation = true;
    const client = hub.seedClient();
    const other = hub.secondConsumer(client.clientId);
    expect(other.clientId).toBe(client.clientId);
    expect(other.consumerId).not.toBe(client.consumerId);
    await discover(client.accessToken);
    await discover(other.accessToken);
    const started = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "shared-client" });
    const executionId = started.body.executionId as string;
    await request(app).post("/api/gestao/acoes/entrada").set(auth(client.accessToken)).send({
      agentId,
      execution_id: executionId,
      message_id: "m1",
      sequence: 0,
      data_base64: "QQ==",
    });
    const otherInput = await request(app)
      .post("/api/gestao/acoes/entrada")
      .set(auth(other.accessToken))
      .send({
        agentId,
        execution_id: executionId,
        message_id: "m1",
        sequence: 0,
        data_base64: "QQ==",
      });
    expect(otherInput.status).toBe(403);
    const otherOut = await request(app)
      .post("/api/gestao/acoes/saida")
      .set(auth(other.accessToken))
      .send({
        agentId,
        execution_id: executionId,
        after_sequence: 0,
        max_bytes: GESTAO_F07_INPUT_BLOCK_BYTES,
      });
    expect(otherOut.status).toBe(403);
    const otherHist = await request(app)
      .post("/api/gestao/acoes/acompanhar")
      .set(auth(other.accessToken))
      .send({ agentId, execution_id: executionId });
    expect(otherHist.status).toBe(403);
    const otherCancel = await request(app)
      .post("/api/gestao/acoes/cancelar")
      .set(auth(other.accessToken))
      .send({ agentId, execution_id: executionId });
    expect(otherCancel.status).toBe(403);
    const otherFind = await request(app)
      .post("/api/gestao/acoes/conciliar")
      .set(auth(other.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "shared-client" });
    expect(otherFind.status).toBe(200);
    expect(otherFind.body.found).toBe(false);
    expect(otherFind.body.retryAuthorized).toBe(false);
  });

  it("I/O identity, sequence and close revision when fake homologation is on", async () => {
    hub.actionIoHomologation = true;
    const client = hub.seedClient();
    await discover(client.accessToken);
    const started = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({
        agentId,
        action_id: "published-restart",
        idempotency_key: "io-on",
        io: { version: 1, mode: "faithful", close_input: false },
      });
    const executionId = started.body.executionId as string;
    const first = await request(app)
      .post("/api/gestao/acoes/entrada")
      .set(auth(client.accessToken))
      .send({
        agentId,
        execution_id: executionId,
        message_id: "m1",
        sequence: 0,
        data_base64: "QQ==",
      });
    expect(first.status).toBe(200);
    const skipped = await request(app)
      .post("/api/gestao/acoes/entrada")
      .set(auth(client.accessToken))
      .send({
        agentId,
        execution_id: executionId,
        message_id: "m1",
        sequence: 2,
        data_base64: "QQ==",
      });
    expect(skipped.status).toBe(409);
    const closed = await request(app)
      .post("/api/gestao/acoes/fechar-entrada")
      .set(auth(client.accessToken))
      .send({ agentId, execution_id: executionId, message_id: "m2", sequence: 1 });
    expect(closed.body.closed).toBe(true);
    const late = await request(app)
      .post("/api/gestao/acoes/entrada")
      .set(auth(client.accessToken))
      .send({
        agentId,
        execution_id: executionId,
        message_id: "m1",
        sequence: 1,
        data_base64: "QQ==",
      });
    expect(late.status).toBe(409);
    const status = await request(app)
      .post("/api/gestao/acoes/estado-entrada")
      .set(auth(client.accessToken))
      .send({ agentId, execution_id: executionId, message_id: "m1" });
    expect(status.body.contentRecovered).toBe(false);
    expect(status.body.lastSequence).toBe(0);
    const output = await request(app)
      .post("/api/gestao/acoes/saida")
      .set(auth(client.accessToken))
      .send({
        agentId,
        execution_id: executionId,
        after_sequence: 3,
        max_bytes: GESTAO_F07_INPUT_BLOCK_BYTES,
      });
    expect(output.body.gap).toBe(true);
    expect(output.body.captureComplete).toBe(false);
    expect(output.body.processEnded).toBe(false);
    const catalog = await request(app)
      .post("/api/gestao/acoes/catalogo")
      .set(auth(client.accessToken))
      .send({ agentId });
    expect(catalog.body.ioEligibilityInferred).toBe(false);
    expect(catalog.body.actions).toEqual([
      expect.objectContaining({ actionId: "published-restart", ioEligible: false, granted: true }),
    ]);
    const found = await request(app)
      .post("/api/gestao/acoes/conciliar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "io-on" });
    expect(found.body.found).toBe(true);
    expect(found.body.retryAuthorized).toBe(false);
    const absent = await request(app)
      .post("/api/gestao/acoes/conciliar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "missing" });
    expect(absent.body.found).toBe(false);
    expect(absent.body.retryAuthorized).toBe(false);
  });

  it("V09: GET does not execute, hidden tool is refused, double POST keeps unique effect", async () => {
    const client = hub.seedClient();
    await discover(client.accessToken);
    const getExec = await request(app)
      .get("/api/gestao/acoes/executar")
      .set(auth(client.accessToken));
    expect(getExec.status).toBe(404);
    const hidden = await request(app)
      .post("/api/gestao/acoes/comandos")
      .set(auth(client.accessToken))
      .send({
        agentId,
        command: { jsonrpc: "2.0", id: "x", method: "agent.action.hiddenTool", params: {} },
      });
    expect(hidden.body.items[0].success).toBe(false);
    expect(hidden.body.items[0].error.code).toBe("GESTAO_FORBIDDEN");
    const first = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "v09" });
    const second = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "v09" });
    expect(second.body.executionId).toBe(first.body.executionId);
  });

  it("V16: hub 503 is distinct from HTTP 200 with per-item RPC refusal", async () => {
    const client = hub.seedClient();
    hub.commandMode = "hub_down";
    const down = await discover(client.accessToken);
    expect(down.status).toBe(503);

    hub.commandMode = "ok";
    await discover(client.accessToken);
    hub.commandMode = "http_202";
    const accepted = await request(app)
      .post("/api/gestao/acoes/comandos")
      .set(auth(client.accessToken))
      .send({
        agentId,
        command: { jsonrpc: "2.0", id: "late", method: "rpc.discover", params: {} },
      });
    expect(accepted.status).toBe(200);
    expect(accepted.body.items[0].error.code).toBe("GESTAO_OUTCOME_UNKNOWN");
    expect(accepted.body.executionProven).toBe(false);
  });

  it("revalidates after long wait and does not mount /management/* or /mcp/gestao", async () => {
    const client = hub.seedClient();
    await discover(client.accessToken);
    nowMs += GESTAO_F07_LONG_WAIT_MS + 1;
    const stale = await request(app)
      .post("/api/gestao/acoes/validar")
      .set(auth(client.accessToken))
      .send({ agentId, action_id: "published-restart", idempotency_key: "late" });
    expect(stale.status).toBe(409);

    const health = await request(app).get("/api/f07/health");
    expect(health.status).toBe(200);
    expect(health.body.port).toBe(GESTAO_F07_PORTS.mcp);
    expect(health.body.managementRoutesMounted).toBe(false);
    expect(health.body.mcpGestaoMounted).toBe(false);
    expect(health.body.actionIoHomologation).toBe(false);
    expect(health.body.f04InProduction).toBe(false);
    expect(gestaoF07MountsManagementRoutes(app)).toBe(false);
    expect(hub.restAdapterUsed).toBe(false);
    expect(hub.catalogFromF03).toBe(false);
    const missing = await request(app)
      .get("/api/v1/management/agents")
      .set(auth(client.accessToken));
    expect(missing.status).toBe(404);
    const compose = readFileSync(resolve("src/composition/compose-gestao-f07.ts"), "utf8");
    expect(compose).toContain("GESTAO_F07_PORT");
    expect(compose).not.toContain("ENABLE_ACTION_IO_HOMOLOGATION=true");
  });

  it("R011 exige anúncio bilateral versionado, método e instalação da negociação", async () => {
    hub.actionIoHomologation = true;
    const { accessToken } = hub.seedClient();
    const list = (id = agentId) =>
      request(app).post("/api/gestao/acoes/catalogo").set(auth(accessToken)).send({ agentId: id });
    hub.catalogVersion = 2;
    expect((await discover(accessToken)).body.bilateralCatalog).toBe(false);
    await list().expect(503);
    hub.catalogVersion = 1;
    hub.ioVersion = 2;
    await discover(accessToken);
    await list().expect(503);
    hub.ioVersion = 1;
    await discover(accessToken);
    await list(randomUUID()).expect(403);
    expect(hub.sentMethods).not.toContain("agent.action.listAvailable");
    await list().expect(200);
    expect(hub.sentMethods).toContain("agent.action.listAvailable");
  });
  it("R007–R010 trava reenvio concorrente, recusa mudança de bytes e só confirma captura sem lacuna", async () => {
    hub.actionIoHomologation = true;
    const { accessToken } = hub.seedClient();
    await discover(accessToken);
    const post = (path: string, body: object) =>
      request(app)
        .post("/api/gestao/acoes/" + path)
        .set(auth(accessToken))
        .send({ agentId, ...body });
    const run = () =>
      post("executar", {
        action_id: "published-restart",
        idempotency_key: "same",
        io: { version: 1, mode: "faithful" },
      });
    const [first, second] = await Promise.all([run(), run()]);
    expect(first.body.executionId).toEqual(second.body.executionId);
    expect(hub.sentMethods.filter((m) => m === "agent.action.run")).toHaveLength(1);
    const execution_id = String(first.body.executionId);
    const input = { execution_id, message_id: "m", sequence: 0, data_base64: "QQ==" };
    await post("entrada", input).expect(200);
    await post("entrada", input).expect(200);
    await post("entrada", { ...input, data_base64: "Qg==" }).expect(409);
    expect(hub.sentMethods.filter((m) => m === "agent.action.sendInput")).toHaveLength(1);
    const read = (after_sequence: number) =>
      post("saida", { execution_id, after_sequence, max_bytes: 65536 });
    hub.events = [
      { sequence: 1, type: "output", stream: "stdout", offset: 0, data_base64: "QQ==" },
      { sequence: 2, type: "process_exited" },
    ];
    hub.outputComplete = true;
    const partial = await read(0).expect(200);
    expect(partial.body).toMatchObject({
      nextSequence: 2,
      complete: false,
      processEnded: true,
      bytes: 1,
    });
    expect(partial.text).not.toContain("QQ==");
    hub.events = [
      { sequence: 3, type: "output", stream: "stdout", offset: 0, data_base64: "Qg==" },
    ];
    await read(2).expect(503);
    hub.events = [{ sequence: 3, type: "completed" }];
    expect((await read(2)).body).toMatchObject({ nextSequence: 3, complete: true });
    expect((await read(1)).body).toMatchObject({ gap: true, complete: false });
  });

  it("run with io param is refused while homologation is off", async () => {
    const client = hub.seedClient();
    await discover(client.accessToken);
    const refused = await request(app)
      .post("/api/gestao/acoes/executar")
      .set(auth(client.accessToken))
      .send({
        agentId,
        action_id: "published-restart",
        idempotency_key: "with-io",
        io: { version: 1, mode: "faithful", close_input: true },
      });
    expect(refused.status).toBe(503);
    expect(hub.sentMethods).not.toContain("agent.action.run");
  });

  it.skip("V19 live agent socket returning HTTP 200 + JSON-RPC (no agent fixture; skip ≠ pass)", () => {
    expect(process.env.GESTAO_F07_LIVE_AGENT).toBe("1");
    expect.fail("live agent socket is not available in this worktree");
  });

  it.skip("V19 ENABLE_ACTION_IO_HOMOLOGATION live path (flag stays off; skip ≠ pass)", () => {
    expect(process.env.ENABLE_ACTION_IO_HOMOLOGATION).toBe("true");
    expect.fail("I/O homologation must stay off in test-server and production");
  });

  it.skip("H066 closed with all RPC lines (I03 only; skip ≠ pass)", () => {
    expect(process.env.GESTAO_I03_H066).toBe("1");
    expect.fail("H066 closes only in I03");
  });
});
