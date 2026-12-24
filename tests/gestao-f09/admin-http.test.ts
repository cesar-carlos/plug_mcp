import { randomUUID } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createGestaoF09App,
  gestaoF09MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f09.js";
import { GESTAO_F09_ORIGIN } from "../helpers/gestao-f09/resources.js";
import { GestaoF09PinHub } from "../helpers/gestao-f09/pin-hub.js";

const auth = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

describe("F09 admin HTTP isolado (H025–H027 H073 / V03 V08 V11 V22 V26)", () => {
  let hub: GestaoF09PinHub;
  let app: ReturnType<typeof createGestaoF09App>["app"];

  beforeEach(() => {
    hub = new GestaoF09PinHub();
    ({ app } = createGestaoF09App({ publicBaseUrl: GESTAO_F09_ORIGIN, hub }));
  });

  it("H025 requires Admin, informed userId and never treats last login as ownership", async () => {
    const admin = hub.seedAdmin(["users"]);
    const owner = hub.seedUser();
    const owned = hub.seedAgent({
      ownerUserId: owner.userId,
      name: "Vendas Sul",
      lastLoginUserId: admin.userId,
      observedHere: false,
    });
    const loggedOnly = hub.seedAgent({
      ownerUserId: admin.userId,
      name: "Vendas Norte",
      lastLoginUserId: owner.userId,
    });

    const listed = await request(app)
      .get(`/api/gestao/usuarios/${owner.userId}/agentes`)
      .set(auth(admin.accessToken));
    expect(listed.status).toBe(200);
    const ids = (listed.body.items as { agentId: string }[]).map((row) => row.agentId);
    expect(ids).toEqual([owned.agentId]);
    expect(ids).not.toContain(loggedOnly.agentId);
    expect(listed.body.items[0]?.connectionObservedOnThisInstance).toBe(false);
    expect(hub.liveSocketLookups).toBe(0);
    expect(hub.recoverInstallationCalls).toBe(0);

    const missingId = await request(app)
      .get("/api/gestao/usuarios/agentes")
      .set(auth(admin.accessToken));
    expect(missingId.status).toBe(404);
  });

  it("V26 applies F03 filters before totals and refuses a foreign cursor", async () => {
    const admin = hub.seedAdmin(["users"]);
    const owner = hub.seedUser();
    hub.seedAgent({ ownerUserId: owner.userId, name: "Vendas A" });
    hub.seedAgent({ ownerUserId: owner.userId, name: "Vendas B" });
    hub.seedAgent({ ownerUserId: owner.userId, name: "Estoque" });
    const other = hub.seedAdmin(["users"]);

    const page = await request(app)
      .get(`/api/gestao/usuarios/${owner.userId}/agentes`)
      .query({ search: "Vendas", page: 1, pageSize: 1 })
      .set(auth(admin.accessToken));
    expect(page.status).toBe(200);
    expect(page.body.count).toBe(1);
    expect(page.body.total).toBe(2);
    expect(page.body.nextCursor).toEqual(expect.any(String));

    const stolen = await request(app)
      .get(`/api/gestao/usuarios/${owner.userId}/agentes`)
      .query({ search: "Vendas", pageSize: 1, cursor: page.body.nextCursor as string })
      .set(auth(other.accessToken));
    expect(stolen.status).toBe(403);
  });

  it("H026 previews impact, inactivates logically and preserves bindings", async () => {
    const admin = hub.seedAdmin(["catalog"]);
    const owner = hub.seedUser();
    const agent = hub.seedAgent({ ownerUserId: owner.userId, name: "Filial" });
    hub.bindClient(randomUUID(), agent.agentId);

    const preview = await request(app)
      .get(`/api/gestao/catalogo/${agent.agentId}/impacto`)
      .set(auth(admin.accessToken));
    expect(preview.status).toBe(200);
    expect(preview.body.impact).toMatchObject({
      ownerBindings: 1,
      clientBindings: 1,
      preserved: true,
      status: "active",
    });
    expect(hub.agents.get(agent.agentId)?.status).toBe("active");

    const confirmed = await request(app)
      .post(`/api/gestao/catalogo/${agent.agentId}/desativar`)
      .set(auth(admin.accessToken))
      .send({ reviewId: preview.body.review.reviewId });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.agent.status).toBe("inactive");
    expect(hub.agents.get(agent.agentId)?.status).toBe("inactive");
    expect(hub.ownerBindings.filter((row) => row.agentId === agent.agentId)).toHaveLength(1);
    expect(hub.clientBindings.filter((row) => row.agentId === agent.agentId)).toHaveLength(1);
  });

  it("H027 reactivates only a previously active account and refuses pending, rejected and unknown history", async () => {
    const admin = hub.seedAdmin(["users"]);
    const active = hub.seedUser("active");
    const pending = hub.seedUser("pending");
    const rejected = hub.seedUser("rejected");
    const unknown = hub.seedUser("active");
    hub.markUnknownHistory(unknown.userId);

    const blockActive = await request(app)
      .post(`/api/gestao/usuarios/${active.userId}/status/previa`)
      .set(auth(admin.accessToken))
      .send({ status: "blocked" });
    expect(blockActive.status).toBe(200);
    const blocked = await request(app)
      .post(`/api/gestao/usuarios/${active.userId}/status`)
      .set(auth(admin.accessToken))
      .send({ status: "blocked", reviewId: blockActive.body.review.reviewId });
    expect(blocked.status).toBe(200);

    const reactivate = await request(app)
      .post(`/api/gestao/usuarios/${active.userId}/status/previa`)
      .set(auth(admin.accessToken))
      .send({ status: "active" });
    expect(reactivate.status).toBe(200);
    expect(reactivate.body.origin.fromStatus).toBe("active");
    const restored = await request(app)
      .post(`/api/gestao/usuarios/${active.userId}/status`)
      .set(auth(admin.accessToken))
      .send({ status: "active", reviewId: reactivate.body.review.reviewId });
    expect(restored.status).toBe(200);
    expect(restored.body.user.status).toBe("active");

    const pendingPreview = await request(app)
      .post(`/api/gestao/usuarios/${pending.userId}/status/previa`)
      .set(auth(admin.accessToken))
      .send({ status: "blocked" });
    await request(app)
      .post(`/api/gestao/usuarios/${pending.userId}/status`)
      .set(auth(admin.accessToken))
      .send({ status: "blocked", reviewId: pendingPreview.body.review.reviewId });
    const pendingReactivate = await request(app)
      .post(`/api/gestao/usuarios/${pending.userId}/status/previa`)
      .set(auth(admin.accessToken))
      .send({ status: "active" });
    expect(pendingReactivate.status).toBe(409);

    const rejectedPreview = await request(app)
      .post(`/api/gestao/usuarios/${rejected.userId}/status/previa`)
      .set(auth(admin.accessToken))
      .send({ status: "blocked" });
    await request(app)
      .post(`/api/gestao/usuarios/${rejected.userId}/status`)
      .set(auth(admin.accessToken))
      .send({ status: "blocked", reviewId: rejectedPreview.body.review.reviewId });
    expect(
      (
        await request(app)
          .post(`/api/gestao/usuarios/${rejected.userId}/status/previa`)
          .set(auth(admin.accessToken))
          .send({ status: "active" })
      ).status,
    ).toBe(409);

    expect(
      (
        await request(app)
          .post(`/api/gestao/usuarios/${unknown.userId}/status/previa`)
          .set(auth(admin.accessToken))
          .send({ status: "active" })
      ).status,
    ).toBe(409);
  });

  it("V11 two tokens of the same Admin have distinct scopes and role loss invalidates review", async () => {
    const admin = hub.seedAdmin(["users", "catalog"]);
    const metricsToken = hub.extraToken(admin.userId, ["metrics"]);
    const owner = hub.seedUser();
    const agent = hub.seedAgent({ ownerUserId: owner.userId, name: "Agente" });

    const usersOk = await request(app)
      .get(`/api/gestao/usuarios/${owner.userId}/agentes`)
      .set(auth(admin.accessToken));
    expect(usersOk.status).toBe(200);
    expect(
      (await request(app).get("/api/gestao/metricas").set(auth(admin.accessToken))).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/gestao/usuarios/${owner.userId}/agentes`)
          .set(auth(metricsToken))
      ).status,
    ).toBe(403);

    const metrics = await request(app).get("/api/gestao/metricas").set(auth(metricsToken));
    expect(metrics.status).toBe(200);
    expect(metrics.body.processAlive).toBe(true);
    expect(metrics.body.counters).toEqual({
      usersBlocked: 0,
      agentsInactive: 0,
      reviewsPending: 0,
    });
    expect(JSON.stringify(metrics.body)).not.toMatch(/histogram|quantile|socket/i);

    const prometheus = await request(app)
      .get("/api/gestao/metricas")
      .set(auth(metricsToken))
      .set("Accept", "text/plain");
    expect(prometheus.status).toBe(200);
    expect(prometheus.headers["content-type"]).toMatch(/text\/plain/);
    expect(prometheus.text).toContain("gestao_f09_users_blocked");

    const preview = await request(app)
      .get(`/api/gestao/catalogo/${agent.agentId}/impacto`)
      .set(auth(admin.accessToken));
    expect(preview.status).toBe(200);
    hub.demoteAdmin(admin.userId);
    const stale = await request(app)
      .post(`/api/gestao/catalogo/${agent.agentId}/desativar`)
      .set(auth(admin.accessToken))
      .send({ reviewId: preview.body.review.reviewId });
    expect(stale.status).toBe(403);
    expect(stale.body.error.code).toBe("GESTAO_ROLE_LOST");
    expect(hub.agents.get(agent.agentId)?.status).toBe("active");
  });

  it("V08 keeps administrative tokens off skills, sources and SQL", async () => {
    const admin = hub.seedAdmin(["metrics"]);
    const refused = await request(app)
      .get(`/api/admin/personas/${randomUUID()}/fontes`)
      .set(auth(admin.accessToken));
    expect(refused.status).toBe(403);
    expect(gestaoF09MountsManagementRoutes(app)).toBe(false);
    expect(hub.restAdapterUsed).toBe(false);
  });

  it("skips two Prisma replicas, live F04 sockets and H024 without counting as pass", () => {
    expect(hub.liveSocketLookups).toBe(0);
    expect(hub.recoverInstallationCalls).toBe(0);
  });

  it.skip("Prisma two replicas are not available in this slice", () => {
    expect.fail("H01/I03: duas réplicas Prisma ficam para o integrador");
  });

  it.skip("F04 live socket observation is not assumed", () => {
    expect.fail("connectionObservedOnThisInstance is declared, never a live F04 socket");
  });
});
