import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  createGestaoF03App,
  gestaoF03MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f03.js";
import { GESTAO_F03_ORIGIN, GESTAO_F03_PORTS } from "../helpers/gestao-f03/resources.js";
import { GestaoF03PinHub } from "../helpers/gestao-f03/pin-hub.js";

describe("F03 catalog HTTP isolado (V26 / H020–H023)", () => {
  const hub = new GestaoF03PinHub();
  const { app } = createGestaoF03App({ publicBaseUrl: GESTAO_F03_ORIGIN, hub });
  const admin = hub.seedUser(true);
  const owner = hub.seedUser(false);
  const other = hub.seedUser(false);
  const ownActive = hub.seedAgent({ ownerUserId: admin.userId, name: "Vendas Admin" });
  const ownInactive = hub.seedAgent({
    ownerUserId: admin.userId,
    name: "Vendas Inativo",
    status: "inactive",
  });
  const ownSecond = hub.seedAgent({ ownerUserId: admin.userId, name: "Vendas Extra" });
  const otherAgent = hub.seedAgent({ ownerUserId: other.userId, name: "Filial Norte" });
  const ownerAgent = hub.seedAgent({ ownerUserId: owner.userId, name: "Filial Sul" });
  hub.markConnectedHere(ownActive.agentId);
  hub.markConnectedHere(otherAgent.agentId);
  hub.markConnectedOtherReplica(ownerAgent.agentId);

  it("H020 lists only the Admin's own agents on /api/gestao/agentes", async () => {
    const listed = await request(app)
      .get("/api/gestao/agentes")
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(listed.status).toBe(200);
    const ids = (listed.body.items as { agentId: string }[]).map((row) => row.agentId);
    expect(ids).toEqual(
      expect.arrayContaining([ownActive.agentId, ownInactive.agentId, ownSecond.agentId]),
    );
    expect(ids).not.toContain(otherAgent.agentId);
    expect(ids).not.toContain(ownerAgent.agentId);
    expect(listed.body.total).toBe(3);
    expect(listed.body.scope).toBe("personal");
    expect(hub.clientAgentAccess).toEqual([]);
    expect(hub.recoverInstallationCalls).toBe(0);
    expect(hub.restAdapterUsed).toBe(false);
  });

  it("H021 separates personal connected listing from Admin global", async () => {
    const personal = await request(app)
      .get("/api/gestao/agentes/conectados")
      .query({ scope: "personal", page: 1, pageSize: 20 })
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(personal.status).toBe(200);
    const personalIds = (personal.body.items as { agentId: string }[]).map((row) => row.agentId);
    expect(personalIds).toEqual([ownActive.agentId]);
    expect(personal.body.total).toBe(1);
    expect(personal.body.scope).toBe("personal");
    expect(
      (personal.body.items as { connectionObservedOnThisInstance: boolean }[])[0]
        ?.connectionObservedOnThisInstance,
    ).toBe(true);

    const global = await request(app)
      .get("/api/gestao/agentes/conectados")
      .query({ scope: "global", page: 1, pageSize: 20 })
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(global.status).toBe(200);
    const globalIds = (global.body.items as { agentId: string }[]).map((row) => row.agentId);
    expect(globalIds).toEqual(expect.arrayContaining([ownActive.agentId, otherAgent.agentId]));
    expect(globalIds).not.toContain(ownerAgent.agentId);
    expect(global.body.total).toBe(2);

    const refused = await request(app)
      .get("/api/gestao/agentes/conectados")
      .query({ scope: "global" })
      .set("Authorization", `Bearer ${owner.accessToken}`);
    expect(refused.status).toBe(403);
  });

  it("H022 applies scope before totals and pagination and refuses a foreign cursor", async () => {
    const page = await request(app)
      .get("/api/gestao/catalogo")
      .query({ scope: "personal", search: "Vendas", page: 1, pageSize: 1 })
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(page.status).toBe(200);
    expect(page.body.count).toBe(1);
    expect(page.body.total).toBe(3);
    expect(page.body.scope).toBe("personal");
    const firstId = page.body.items[0]?.agentId as string;
    expect(firstId).not.toBe(otherAgent.agentId);
    expect(page.body.nextCursor).toEqual(expect.any(String));

    const next = await request(app)
      .get("/api/gestao/catalogo")
      .query({
        scope: "personal",
        search: "Vendas",
        pageSize: 1,
        cursor: page.body.nextCursor as string,
      })
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(next.status).toBe(200);
    expect(next.body.items[0]?.agentId).not.toBe(firstId);
    expect(next.body.total).toBe(3);

    const stolen = await request(app)
      .get("/api/gestao/catalogo")
      .query({
        scope: "personal",
        search: "Vendas",
        pageSize: 1,
        cursor: page.body.nextCursor as string,
      })
      .set("Authorization", `Bearer ${owner.accessToken}`);
    expect(stolen.status).toBe(403);
    expect(JSON.stringify(stolen.body)).not.toContain(otherAgent.agentId);
  });

  it("H023 returns inactive owned agents and refuses another owner's id", async () => {
    const ok = await request(app)
      .get(`/api/gestao/catalogo/${ownInactive.agentId}`)
      .query({ scope: "personal" })
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(ok.status).toBe(200);
    expect(ok.body.agent.status).toBe("inactive");
    expect(ok.body.agent.inactive).toBe(true);
    expect(ok.body.agent.connectionObservedOnThisInstance).toBe(false);

    const refused = await request(app)
      .get(`/api/gestao/catalogo/${otherAgent.agentId}`)
      .query({ scope: "personal" })
      .set("Authorization", `Bearer ${admin.accessToken}`);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).not.toContain(otherAgent.agentId);
  });

  it("lists catalog without reinstalling and without F01 access or F02 REST", async () => {
    const listed = await request(app)
      .get("/api/gestao/catalogo")
      .query({ scope: "personal" })
      .set("Authorization", `Bearer ${owner.accessToken}`);
    expect(listed.status).toBe(200);
    expect(listed.body.total).toBe(1);
    expect(listed.body.items[0]?.agentId).toBe(ownerAgent.agentId);
    expect(listed.body.items[0]?.connectionObservedOnThisInstance).toBe(false);
    expect(hub.recoverInstallationCalls).toBe(0);
    expect(hub.clientAgentAccess).toEqual([]);
    expect(hub.restAdapterUsed).toBe(false);
  });

  it("does not mount /management/* or /mcp/gestao", async () => {
    expect(gestaoF03MountsManagementRoutes(app)).toBe(false);
    expect(GESTAO_F03_PORTS.mcp).toBe(5318);
    const health = await request(app).get("/api/f03/health");
    expect(health.body.managementRoutesMounted).toBe(false);
    expect(health.body.mcpGestaoMounted).toBe(false);
    const management = await request(app).get("/api/v1/management/agents");
    expect(management.status).toBe(404);
    const mcpGestao = await request(app).post("/mcp/gestao");
    expect(mcpGestao.status).toBe(404);
    const compose = readFileSync(resolve("src/composition/compose-gestao-f03.ts"), "utf8");
    expect(compose).not.toMatch(/PlugServerRestAdapter|clientAgentAccess|recover-installation/);
  });

  it.skip("V26 connection observed on another Prisma replica (no two-replica fixture; skip ≠ pass)", () => {
    expect(hub.connectedOtherReplica.has(ownerAgent.agentId)).toBe(true);
    expect.fail("two Prisma replicas are not available in this worktree");
  });
});
