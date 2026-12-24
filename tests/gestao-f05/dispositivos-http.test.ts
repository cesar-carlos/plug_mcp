import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createGestaoF05App,
  gestaoF05MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f05.js";
import { GESTAO_F05_PIN_GAPS } from "../../src/domain/persona-v2/gestao/dispositivos.js";
import { GESTAO_F05_ORIGIN, GESTAO_F05_PORTS } from "../helpers/gestao-f05/resources.js";
import { GestaoF05PinHub } from "../helpers/gestao-f05/pin-hub.js";

const auth = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

const pushBody = {
  consent: true as const,
  endpoint: "https://fcm.googleapis.com/fcm/send/f05-test",
  keys: { p256dh: "public-key-material", auth: "auth-secret-material" },
};

describe("F05 dispositivos HTTP isolado (H067–H070, V12/V17)", () => {
  let now: Date;
  let hub: GestaoF05PinHub;
  let app: ReturnType<typeof createGestaoF05App>["app"];

  beforeEach(() => {
    now = new Date("2026-12-22T15:00:00.000Z");
    hub = new GestaoF05PinHub({ now: () => now });
    ({ app } = createGestaoF05App({
      publicBaseUrl: GESTAO_F05_ORIGIN,
      sessions: hub,
      hub,
      clock: { now: () => now },
    }));
  });

  it("H067 issues a 24h local-read lease for 1–100 approved IDs and refuses traffic", async () => {
    const client = hub.seedClient();
    const agentId = hub.seedAgent();
    hub.grantAccess(client.clientId, agentId);

    const issued = await request(app)
      .post("/api/admin/dispositivos/leitura-local")
      .set(auth(client.accessToken))
      .send({ agentIds: [agentId] });
    expect(issued.status).toBe(200);
    expect(issued.headers["cache-control"]).toBe("no-store");
    expect(issued.body).toMatchObject({
      kind: "leitura_local",
      validityHours: 24,
      purpose: "local-read",
      credential: false,
      enablesTraffic: false,
      enablesEffects: false,
      grant: {
        version: 1,
        userId: client.clientId,
        agentIds: [agentId],
        issuedAt: "2026-12-22T15:00:00.000Z",
        expiresAt: "2026-12-23T15:00:00.000Z",
      },
    });

    const asCredential = await request(app)
      .get("/api/admin/dispositivos/push-key")
      .set({ Authorization: `Bearer ${JSON.stringify(issued.body.grant)}` });
    expect(asCredential.status).toBe(401);

    const traffic = await request(app)
      .post("/api/admin/dispositivos/consulta")
      .set(auth(client.accessToken))
      .send({});
    expect(traffic.status).toBe(403);
    expect(traffic.body.error.code).toBe("GESTAO_FORBIDDEN");

    const effect = await request(app)
      .post("/api/admin/dispositivos/efeito")
      .set(auth(client.accessToken))
      .send({});
    expect(effect.status).toBe(403);
  });

  it("H067 refuses empty, duplicate, oversized or unapproved IDs", async () => {
    const client = hub.seedClient();
    const other = hub.seedClient();
    const agentId = hub.seedAgent();
    const inactive = hub.seedAgent("inactive");
    hub.grantAccess(client.clientId, agentId);
    hub.grantAccess(client.clientId, inactive);

    expect(
      (
        await request(app)
          .post("/api/admin/dispositivos/leitura-local")
          .set(auth(client.accessToken))
          .send({ agentIds: [] })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/admin/dispositivos/leitura-local")
          .set(auth(client.accessToken))
          .send({ agentIds: [agentId, agentId] })
      ).status,
    ).toBe(400);
    const tooMany = Array.from({ length: 101 }, () => randomUUID());
    expect(
      (
        await request(app)
          .post("/api/admin/dispositivos/leitura-local")
          .set(auth(client.accessToken))
          .send({ agentIds: tooMany })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/admin/dispositivos/leitura-local")
          .set(auth(other.accessToken))
          .send({ agentIds: [agentId] })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/admin/dispositivos/leitura-local")
          .set(auth(client.accessToken))
          .send({ agentIds: [inactive] })
      ).status,
    ).toBe(403);
  });

  it("H068 returns only the public key and requires availability before permission", async () => {
    const client = hub.seedClient();
    const available = await request(app)
      .get("/api/admin/dispositivos/push-key")
      .set(auth(client.accessToken));
    expect(available.status).toBe(200);
    expect(available.body).toEqual({ enabled: true, publicKey: "pwa-public-key-only" });
    expect(JSON.stringify(available.body)).not.toContain(hub.privateKeyValue);
    expect(Object.keys(available.body).sort()).toEqual(["enabled", "publicKey"]);

    hub.pushEnabled = false;
    const disabled = await request(app)
      .get("/api/admin/dispositivos/push-key")
      .set(auth(client.accessToken));
    expect(disabled.body).toEqual({ enabled: false, publicKey: null });
    const refused = await request(app)
      .put(`/api/admin/dispositivos/inscricoes/${randomUUID()}`)
      .set(auth(client.accessToken))
      .send(pushBody);
    expect(refused.status).toBe(503);
    expect(GESTAO_F05_PIN_GAPS).toContain("PUSH_PROVIDER_IS_SIMULATED");
  });

  it("H069/H070 bind consent to this browser and isolate two installations", async () => {
    const client = hub.seedClient();
    const other = hub.seedClient();
    const first = randomUUID();
    const second = randomUUID();

    const withoutConsent = await request(app)
      .put(`/api/admin/dispositivos/inscricoes/${first}`)
      .set(auth(client.accessToken))
      .send({ ...pushBody, consent: false });
    expect(withoutConsent.status).toBe(400);

    expect(
      (
        await request(app)
          .put(`/api/admin/dispositivos/inscricoes/${first}`)
          .set(auth(client.accessToken))
          .send(pushBody)
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .put(`/api/admin/dispositivos/inscricoes/${second}`)
          .set(auth(client.accessToken))
          .send({
            ...pushBody,
            endpoint: "https://updates.push.services.mozilla.com/wpush/v2/f05-second",
          })
      ).status,
    ).toBe(204);

    hub.enqueueSimulated(client.clientId, { eventId: "evt-1", type: "access-approved" });
    hub.enqueueSimulated(other.clientId, { eventId: "evt-other", type: "access-revoked" });
    expect(hub.peekPending(client.clientId, first).some((job) => !job.done)).toBe(true);
    expect(hub.peekPending(other.clientId, first)).toEqual([]);

    expect(
      (
        await request(app)
          .delete(`/api/admin/dispositivos/inscricoes/${first}`)
          .set(auth(client.accessToken))
      ).status,
    ).toBe(204);
    expect(hub.peekSubscription(client.clientId, first)).toBeNull();
    expect(hub.peekPending(client.clientId, first).every((job) => job.done)).toBe(true);
    expect(hub.peekSubscription(client.clientId, second)).not.toBeNull();

    expect(
      (
        await request(app)
          .delete(`/api/admin/dispositivos/inscricoes/${first}`)
          .set(auth(client.accessToken))
      ).status,
    ).toBe(204);
    expect(hub.peekSubscription(client.clientId, second)).not.toBeNull();
  });

  it("account switch invalidates the local subscription and snapshot", async () => {
    const client = hub.seedClient();
    const agentId = hub.seedAgent();
    hub.grantAccess(client.clientId, agentId);
    const installationId = randomUUID();
    await request(app)
      .post("/api/admin/dispositivos/leitura-local")
      .set(auth(client.accessToken))
      .send({ agentIds: [agentId] });
    await request(app)
      .put(`/api/admin/dispositivos/inscricoes/${installationId}`)
      .set(auth(client.accessToken))
      .send(pushBody);

    const swapped = await request(app)
      .post("/api/admin/dispositivos/conta/trocar")
      .set(auth(client.accessToken))
      .send({ installationId });
    expect(swapped.status).toBe(200);
    expect(swapped.body).toMatchObject({
      kind: "troca_conta",
      previousClientId: client.clientId,
      snapshotCleared: true,
      subscriptionInvalidated: true,
    });
    expect(hub.peekSubscription(client.clientId, installationId)).toBeNull();
    expect(
      (
        await request(app)
          .get("/api/admin/dispositivos/leitura-local")
          .set(auth(client.accessToken))
      ).status,
    ).toBe(404);
  });

  it("expired local-read and a foreign notification open without effects or private data", async () => {
    const client = hub.seedClient();
    const other = hub.seedClient();
    const agentId = hub.seedAgent();
    hub.grantAccess(client.clientId, agentId);
    await request(app)
      .post("/api/admin/dispositivos/leitura-local")
      .set(auth(client.accessToken))
      .send({ agentIds: [agentId] });

    now = new Date("2026-12-23T15:00:00.000Z");
    const expired = await request(app)
      .get("/api/admin/dispositivos/leitura-local")
      .set(auth(client.accessToken));
    expect(expired.status).toBe(403);
    expect(expired.body.error.message).toContain("expirou");

    const opened = await request(app)
      .post("/api/admin/dispositivos/notificacao/abrir")
      .set(auth(client.accessToken))
      .send({ eventId: "evt-old", type: "access-approved" });
    expect(opened.status).toBe(200);
    expect(opened.body).toEqual({
      kind: "notificacao",
      eventId: "evt-old",
      type: "access-approved",
      privateData: false,
      effect: false,
    });

    const foreign = await request(app)
      .post("/api/admin/dispositivos/notificacao/abrir")
      .set(auth(other.accessToken))
      .send({ eventId: "evt-old", type: "access-approved", clientId: client.clientId });
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe("GESTAO_ACCOUNT_MISMATCH");
  });

  it("push failure and missing session preserve the isolated console", async () => {
    expect((await request(app).get("/api/admin/dispositivos/push-key")).status).toBe(401);
    const health = await request(app).get("/api/f05/health");
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({
      isolated: true,
      task: "F05",
      port: 5338,
      managementRoutesMounted: false,
      serviceWorker: false,
    });
    expect(gestaoF05MountsManagementRoutes(app)).toBe(false);
    const production = readFileSync(resolve("src/composition/compose-gestao-f05.ts"), "utf8");
    expect(production).toContain("GESTAO_F05_PORT = 5338");
    expect(GESTAO_F05_PORTS.mcp).toBe(5338);
  });

  it.skip("Playwright V12 keyboard/mobile/screen-reader on the production console", () => {
    expect.fail("V12 integral de teclado/leitor/largura fica para I03; skip honesto.");
  });

  it.skip("Real Web Push provider delivery", () => {
    expect.fail("Simulação do provedor identificada; entrega real não é pass.");
  });

  it.skip("Prisma push store and F06 REST events", () => {
    expect.fail("Prisma e H071 ficam fora deste recorte isolado; skip honesto.");
  });
});
