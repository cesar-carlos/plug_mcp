import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerClientServices } from "../../../src/infrastructure/http/gestao-client-services.js";
import { gestaoPedidosErrorHandler } from "../../../src/infrastructure/http/gestao-pedidos-http.js";
import { GestaoOwnerReads } from "../../../src/infrastructure/plug-server/gestao-owner-reads.js";

const clientId = "33333333-3333-4333-8333-333333333333";
const agentId = "22222222-2222-4222-8222-222222222222";
const devices = "/api/admin/dispositivos/";
const events = "/api/admin/eventos/";
const eventName = "client:custom.status.changed";
const origin = "https://hub.test";
const issuedAt = "2026-01-01T00:00:00.000Z";
const expiresAt = new Date("2026-01-01T00:15:00.000Z");

function setup(fetchImpl: typeof fetch) {
  const app = express();
  const calls = vi.fn(fetchImpl);
  let live = true;
  registerClientServices(
    app,
    {
      origin: "https://console.test",
      secure: true,
      json: express.json(),
      readAdminSession: (cookie) => cookie ?? "one",
    },
    {
      request: calls,
      origin,
      validateSession: () =>
        Promise.resolve({ owner: { hubClientId: clientId }, accessToken: "fixture", expiresAt }),
      now: () => new Date(issuedAt),
      current: () => (live ? clientId : undefined),
    },
  );
  app.use(gestaoPedidosErrorHandler);
  app.use(
    (
      _error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.sendStatus(403);
    },
  );
  return {
    client: request(app),
    calls,
    revoke: () => {
      live = false;
    },
  };
}

describe("Serviços web do Client", () => {
  it("limita a leitura local à sessão, identidade e conjunto exato de agentes", async () => {
    const data = {
      version: 1,
      userId: clientId,
      agentIds: [agentId],
      issuedAt,
      expiresAt: "2026-01-02T00:00:00.000Z",
    };
    const { client, calls } = setup(() => Promise.resolve(Response.json({ success: true, data })));
    const call = () => client.post(devices + "leitura-local").send({ agentIds: [agentId] });
    const result = await call().expect(200);
    expect(result.body).toEqual({
      agentIds: [agentId],
      issuedAt,
      expiresAt: expiresAt.toISOString(),
    });
    expect(String(calls.mock.calls[0]?.[0])).toBe(
      origin + "/api/v1/client/me/pwa/offline-authorization",
    );
    expect(calls.mock.calls[0]?.[1]).toMatchObject({
      redirect: "error",
      method: "POST",
      headers: { authorization: "Bearer fixture" },
    });
    data.userId = agentId;
    await call().expect(403);
    data.userId = clientId;
    data.agentIds.push(clientId);
    await call().expect(403);
    await client
      .post(devices + "leitura-local")
      .send({ agentIds: [agentId, agentId] })
      .expect(400);
    expect(calls).toHaveBeenCalledTimes(3);
  });
  it("protege as inscrições e não controla a página do console", async () => {
    const key = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url");
    const { client, calls } = setup((_url, options) =>
      Promise.resolve(
        options?.method
          ? new Response(null, { status: 204 })
          : Response.json({
              success: true,
              data: { enabled: true, publicKey: key, secret: "hidden" },
            }),
      ),
    );
    const response = await client.get(devices + "push-key").expect(200);
    expect(response.body).toEqual({ enabled: true, publicKey: key });
    const proof = { installationId: agentId, confirmed: true };
    const entry = {
      ...proof,
      endpoint: "https://fcm.googleapis.com/path",
      keys: { auth: "a".repeat(22), p256dh: key },
    };
    await client
      .post(devices + "inscrever")
      .send({ ...entry, endpoint: "https://other.test" })
      .expect(400);
    await client
      .post(devices + "inscrever")
      .send({ ...entry, confirmed: false })
      .expect(400);
    await client
      .post(devices + "inscrever")
      .send(entry)
      .expect(200, { subscribed: true });
    await client
      .post(devices + "cancelar")
      .send(proof)
      .expect(200, { subscribed: false });
    expect(calls.mock.calls.map(([, init]) => init?.method)).toEqual([undefined, "PUT", "DELETE"]);
    const js = await client.get("/app/notificacoes/" + "a".repeat(64) + "/push.js").expect(200);
    expect(js.text).not.toMatch(/fetch|caches|event.data|localStorage/);
    expect(js.text).toContain("openWindow");
    expect(js.headers["service-worker-allowed"]).toBeUndefined();
  });
  it.each([false, true])(
    "consome uma revisão uma única vez e confere sem reenviar, anexo %s",
    async (attachment) => {
      const { client, calls } = setup((_url, options) =>
        Promise.resolve(
          Response.json(
            {
              success: true,
              eventName,
              recipients: 3,
              idempotencyKey: new Headers(options?.headers).get("Idempotency-Key"),
              internal: "omitir",
            },
            { status: 202 },
          ),
        ),
      );
      await client
        .post(events + "previa")
        .send({ status: "ready", attachment, token: "blocked" })
        .expect(400);
      const preview = await client
        .post(events + "previa")
        .send({ status: "ready", attachment })
        .expect(200);
      const { attemptId } = preview.body as { attemptId: string };
      const publish = () => client.post(events + "publicar").send({ attemptId, confirmed: true });
      await publish().set("Cookie", "other").expect(403);
      await client
        .post(events + "publicar")
        .send({ attemptId })
        .expect(400);
      expect(calls).not.toHaveBeenCalled();
      const results = await Promise.all([publish(), publish()]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
      await client
        .post(events + "conferir")
        .send({ attemptId })
        .expect(200, { eventName, localRecipients: 3 });
      expect(calls).toHaveBeenCalledTimes(1);
      const body = calls.mock.calls[0]?.[1]?.body;
      if (attachment) {
        expect(body).toBeInstanceOf(FormData);
        expect((body as FormData).get("files")).toBeInstanceOf(Blob);
      } else expect(body).toBe(JSON.stringify({ eventName, payload: { status: "ready" } }));
    },
  );
  it("não repete uma emissão incerta nem aceita sessão encerrada", async () => {
    const { client, calls, revoke } = setup(() => Promise.reject(new Error("hidden")));
    const preview = await client
      .post(events + "previa")
      .send({ status: "maintenance", attachment: false })
      .expect(200);
    const { attemptId } = preview.body as { attemptId: string };
    for (let i = 0; i < 2; i++)
      await client
        .post(events + "publicar")
        .send({ attemptId, confirmed: true })
        .expect(403);
    revoke();
    await client.get(devices + "push-key").expect(403);
    expect(calls).toHaveBeenCalledTimes(1);
  });
  it("usa somente o agente do proprietário e distingue as versões", async () => {
    const reader = new GestaoOwnerReads(origin, () =>
      Promise.resolve(
        Response.json({
          agents: [{ agentId, installationVersion: 4, profileVersion: 7, document: "hidden" }],
          page: 1,
          pageSize: 50,
          count: 1,
          total: 1,
        }),
      ),
    );
    expect(await reader.installation("fixture", agentId)).toEqual({
      agentId,
      installationVersion: 4,
    });
    await expect(reader.installation("fixture", clientId)).rejects.toMatchObject({
      code: "AUTHORIZATION_DENIED",
    });
  });
});
