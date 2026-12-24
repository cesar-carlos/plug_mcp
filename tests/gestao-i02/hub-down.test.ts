import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GESTAO_PEDIDOS_PATHS } from "../../src/application/persona-v2/gestao-pedidos-rotas.js";
import {
  createGestaoI02Fixture,
  loadGestaoI02HubFixture,
  type GestaoI02HubFixture,
} from "../helpers/gestao-i02/app.js";
import { GESTAO_I02_HOST_HEADERS } from "../helpers/gestao-i02/resources.js";
import { spawnGestaoI02Hub, type GestaoI02HubProcess } from "../helpers/gestao-i02/spawn-hub.js";

const origin = GESTAO_I02_HOST_HEADERS;

describe("I02 V13 recorte: interrupção hub↔MCP", () => {
  let hub: GestaoI02HubProcess;
  let fixture: GestaoI02HubFixture;
  let runtime: ReturnType<typeof createGestaoI02Fixture>["runtime"];

  beforeAll(async () => {
    hub = await spawnGestaoI02Hub();
    fixture = await loadGestaoI02HubFixture(hub.origin);
    runtime = createGestaoI02Fixture({ hubOrigin: hub.origin, fixture }).runtime;
  }, 40_000);

  afterAll(async () => {
    await hub?.close();
  }, 15_000);

  it("pedido no hub; após parar o processo, a decisão MCP não afirma sucesso", async () => {
    const client = request.agent(runtime.app);
    const owner = request.agent(runtime.app);
    const sul = await client
      .post("/api/admin/login")
      .set(origin)
      .send({ email: fixture.filialSul.email, password: fixture.password });
    expect(sul.status).toBe(200);
    const asked = await client
      .post(GESTAO_PEDIDOS_PATHS.pedidos(fixture.filialSul.clientId))
      .set(origin)
      .set("x-csrf-token", sul.body.csrfToken as string)
      .send({
        attemptId: randomUUID(),
        agentId: fixture.vendasOwnedId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(asked.status).toBe(200);
    const gestao = await owner
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    const inbox = await owner
      .get(GESTAO_PEDIDOS_PATHS.inbox)
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string);
    const pending = (
      inbox.body.items as
        { requestId: string; revision: number; publicRoundRef: string }[] | undefined
    )?.[0];
    expect(pending?.requestId).toEqual(expect.any(String));
    await hub.close();
    const decided = await owner
      .post(GESTAO_PEDIDOS_PATHS.decisao(pending!.requestId))
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send({
        attemptId: randomUUID(),
        expectedRevision: pending!.revision,
        decision: "approve",
        publicRoundRef: pending!.publicRoundRef,
      });
    expect(decided.status).not.toBe(200);
    expect(decided.body.status).not.toBe("confirmed");
    expect(String(decided.body.error?.code ?? decided.body.status ?? decided.status)).not.toBe(
      "confirmed",
    );
  });
});
