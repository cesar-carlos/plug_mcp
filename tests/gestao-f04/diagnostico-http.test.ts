import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createGestaoF04App,
  gestaoF04MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f04.js";
import { GESTAO_F04_ORIGIN, GESTAO_F04_PORTS } from "../helpers/gestao-f04/resources.js";
import { GestaoF04PinHub } from "../helpers/gestao-f04/pin-hub.js";

const auth = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

describe("F04 diagnóstico HTTP isolado (V16 / H066 R001 R002 R023 / H072 H074–H077)", () => {
  let hub: GestaoF04PinHub;
  let app: ReturnType<typeof createGestaoF04App>["app"];
  let token: string;
  let agentId: string;

  beforeEach(() => {
    hub = new GestaoF04PinHub();
    ({ app } = createGestaoF04App({ publicBaseUrl: GESTAO_F04_ORIGIN, hub }));
    token = hub.seedActor().accessToken;
    agentId = randomUUID();
  });

  it("distinguishes ping, live, redis, ready and overall hub health", async () => {
    hub.ready = false;
    const ping = await request(app).get("/api/gestao/diagnostico/ping").set(auth(token));
    const live = await request(app).get("/api/gestao/diagnostico/live").set(auth(token));
    const redis = await request(app).get("/api/gestao/diagnostico/redis").set(auth(token));
    const ready = await request(app).get("/api/gestao/diagnostico/ready").set(auth(token));
    const overall = await request(app).get("/api/gestao/diagnostico/saude").set(auth(token));

    expect(ping.status).toBe(200);
    expect(ping.body.kind).toBe("conectividade");
    expect(ping.body.impliesReady).toBe(false);
    expect(ping.body.impliesAgent).toBe(false);
    expect(live.status).toBe(200);
    expect(live.body.kind).toBe("processo");
    expect(live.body.available).toBe(true);
    expect(redis.status).toBe(200);
    expect(redis.body.kind).toBe("redis");
    expect(redis.body.redisReason).toBe("skipped");
    expect(ready.status).toBe(503);
    expect(ready.body.kind).toBe("prontidao");
    expect(overall.status).toBe(503);
    expect(overall.body.kind).toBe("estado_geral");
    expect(overall.body.origem).toBe("hub");
  });

  it("treats Redis skipped as distinct from circuit_open 503", async () => {
    const skipped = await request(app).get("/api/gestao/diagnostico/redis").set(auth(token));
    expect(skipped.status).toBe(200);
    expect(skipped.body.redisReason).toBe("skipped");

    hub.redis = {
      httpStatus: 503,
      payload: {
        status: "degraded",
        modules: { adapter: { active: false, reason: "circuit_open" } },
      },
    };
    const open = await request(app).get("/api/gestao/diagnostico/redis").set(auth(token));
    expect(open.status).toBe(503);
    expect(open.body.redisReason).toBe("circuit_open");
  });

  it("negotiates live session methods and hides F07/F08 even if advertised", async () => {
    const discovered = await request(app)
      .post("/api/gestao/diagnostico/descobrir")
      .set(auth(token))
      .send({ agentId });
    expect(discovered.status).toBe(200);
    expect(discovered.body.kind).toBe("descoberta");
    expect(discovered.body.methods).toEqual([
      "agent.getHealth",
      "agent.getProfile",
      "rpc.discover",
    ]);
    expect(discovered.body.actionIoHomologation).toBe(false);
    expect(discovered.body.catalogVersion).toBeNull();
    expect(discovered.body.methods).not.toContain("agent.action.run");
    expect(discovered.body.methods).not.toContain("sql.execute");
  });

  it("distinguishes agent health from hub availability", async () => {
    await request(app).post("/api/gestao/diagnostico/descobrir").set(auth(token)).send({ agentId });
    const ok = await request(app)
      .post("/api/gestao/diagnostico/saude-agente")
      .set(auth(token))
      .send({ agentId });
    expect(ok.status).toBe(200);
    expect(ok.body.kind).toBe("saude_agente");
    expect(ok.body.origem).toBe("agente");
    expect(ok.body.hubAvailable).toBe(true);
    expect(ok.body.agentReachable).toBe(true);

    hub.commandMode = "agent_offline";
    const offline = await request(app)
      .post("/api/gestao/diagnostico/saude-agente")
      .set(auth(token))
      .send({ agentId });
    expect(offline.status).toBe(200);
    expect(offline.body.hubAvailable).toBe(true);
    expect(offline.body.agentReachable).toBe(false);

    hub.commandMode = "hub_down";
    const down = await request(app)
      .post("/api/gestao/diagnostico/saude-agente")
      .set(auth(token))
      .send({ agentId });
    expect(down.status).toBe(200);
    expect(down.body.hubAvailable).toBe(false);
    expect(down.body.agentReachable).toBe(false);
  });

  it("returns a live profile distinct from catalog and strips personal fields", async () => {
    await request(app).post("/api/gestao/diagnostico/descobrir").set(auth(token)).send({ agentId });
    const profile = await request(app)
      .post("/api/gestao/diagnostico/perfil-vivo")
      .set(auth(token))
      .send({ agentId });
    expect(profile.status).toBe(200);
    expect(profile.body.kind).toBe("perfil_vivo");
    expect(profile.body.catalogConsulted).toBe(false);
    expect(profile.body.profile.name).toBe("Agente Vendas");
    expect(profile.body.profile.email).toBeUndefined();
    expect(profile.body.profile.celular).toBeUndefined();
    expect(profile.body.profile.ownerName).toBeUndefined();
    expect(hub.catalogConsulted).toBe(false);
  });

  it("refuses F07 and F08 methods honestly per item without sending them", async () => {
    await request(app).post("/api/gestao/diagnostico/descobrir").set(auth(token)).send({ agentId });
    const batch = await request(app)
      .post("/api/gestao/diagnostico/comandos")
      .set(auth(token))
      .send({
        agentId,
        command: [
          { jsonrpc: "2.0", id: "h", method: "agent.getHealth", params: {} },
          { jsonrpc: "2.0", id: "a", method: "agent.action.run", params: {} },
          { jsonrpc: "2.0", id: "s", method: "sql.execute", params: { sql: "select 1" } },
        ],
      });
    expect(batch.status).toBe(200);
    expect(batch.body.httpStatus).toBe(200);
    expect(batch.body.items).toHaveLength(3);
    expect(batch.body.items[0].success).toBe(true);
    expect(batch.body.items[1].success).toBe(false);
    expect(batch.body.items[1].error.slice).toBe("F07");
    expect(batch.body.items[2].error.slice).toBe("F08");
    expect(batch.body.executionProven).toBe(false);
  });

  it("refuses JSON-RPC notifications and does not treat HTTP 202 as execution", async () => {
    await request(app).post("/api/gestao/diagnostico/descobrir").set(auth(token)).send({ agentId });
    const notice = await request(app)
      .post("/api/gestao/diagnostico/comandos")
      .set(auth(token))
      .send({
        agentId,
        command: { jsonrpc: "2.0", id: null, method: "agent.getHealth", params: {} },
      });
    expect(notice.status).toBe(200);
    expect(notice.body.notificationAccepted).toBe(false);
    expect(notice.body.items[0].error.code).toBe("GESTAO_VALIDATION");

    hub.commandMode = "http_202";
    const accepted = await request(app)
      .post("/api/gestao/diagnostico/comandos")
      .set(auth(token))
      .send({
        agentId,
        command: { jsonrpc: "2.0", id: "late", method: "agent.getHealth", params: {} },
      });
    expect(accepted.status).toBe(200);
    expect(accepted.body.items[0].error.code).toBe("GESTAO_OUTCOME_UNKNOWN");
    expect(accepted.body.executionProven).toBe(false);
  });

  it("requires discover on the live session before other authorized methods", async () => {
    const refused = await request(app)
      .post("/api/gestao/diagnostico/saude-agente")
      .set(auth(token))
      .send({ agentId });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("GESTAO_CONTRACT_VERSION_MISSING");
  });

  it("does not mount /management/* or /mcp/gestao and does not use F02/F03 adapters", async () => {
    const health = await request(app).get("/api/f04/health");
    expect(health.status).toBe(200);
    expect(health.body.port).toBe(GESTAO_F04_PORTS.mcp);
    expect(health.body.managementRoutesMounted).toBe(false);
    expect(health.body.mcpGestaoMounted).toBe(false);
    expect(health.body.actionIoHomologation).toBe(false);
    expect(gestaoF04MountsManagementRoutes(app)).toBe(false);
    expect(hub.restAdapterUsed).toBe(false);
    expect(hub.clientAgentAccess).toEqual([]);
    const missing = await request(app).get("/api/v1/management/agents").set(auth(token));
    expect(missing.status).toBe(404);
    const compose = readFileSync(resolve("src/composition/compose-gestao-f04.ts"), "utf8");
    expect(compose).toContain("GESTAO_F04_PORT = 5328");
    expect(compose).not.toContain("ENABLE_ACTION_IO_HOMOLOGATION=true");
  });

  it.skip("V16 connection observed on another Prisma replica (no two-replica fixture; skip ≠ pass)", () => {
    expect(process.env.GESTAO_F04_PRISMA_REPLICAS).toBe("2");
    expect.fail("two Prisma replicas are not available in this worktree");
  });
});
