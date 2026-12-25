import express, { type ErrorRequestHandler } from "express";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { registerBrowserAccounts } from "../../../src/infrastructure/http/gestao-browser-accounts.js";
import { registerBrowserRegistration } from "../../../src/infrastructure/http/gestao-browser-registration.js";
import type { GestaoWebSessions } from "../../../src/application/persona-v2/gestao-web-sessions.js";
import type { clientRpc } from "../../../src/infrastructure/plug-server/gestao-client-rpc.js";

const agentId = "11111111-1111-4111-8111-111111111111";
const clientId = "22222222-2222-4222-8222-222222222222";
const base = "/api/publico/contas";
const path = "/api/admin/contas/account/manutencao";
const origin = "https://console.test";
const done: ErrorRequestHandler = (_e, _req, res, _next) => {
  res.status(403).end();
};
const token = "t".repeat(43);
function fixture(
  send: typeof fetch,
  freshId = clientId,
  rpc?: typeof clientRpc,
  verify?: Parameters<typeof registerBrowserAccounts>[6],
) {
  const app = express();
  const ctx = { origin, secure: false, json: express.json(), readAdminSession: () => "session" };
  const auth = {
    hubOrigin: "https://hub.test",
    profile: async (_kind: string, access: string) => ({
      kind: "client" as const,
      clientId: access === "fresh" ? freshId : clientId,
      active: true,
    }),
    login: async () => ({ accessToken: "fresh", refreshToken: "refresh" }),
    logout: vi.fn(async () => "revoked" as const),
  };
  const sessions = {
    resolveAccount: async (_s: string, ref: string) =>
      ref === "account" || ref === clientId
        ? { clientId, accountRef: ref, active: true, accessToken: "active" }
        : null,
    listAdditional: async () => ({ ownerClientId: clientId }),
    readGestao: async () => ({ userId: "owner" }),
    readAsOwner: async (_id: string, fn: (token: string) => Promise<unknown>) => fn("owner"),
  } as unknown as GestaoWebSessions;
  registerBrowserRegistration(app, ctx, auth.hubOrigin, send);
  registerBrowserAccounts(app, ctx, sessions, auth, send, rpc, verify);
  app.use(done);
  return { app, auth };
}
it("H028/030 preserva o código no servidor, separa consulta e decisão e mantém unknown", async () => {
  const { app } = fixture(async (url) =>
    String(url).endsWith("register")
      ? Response.json({ registrationPollToken: token, approvalToken: "secret" }, { status: 201 })
      : Response.json({ status: "unknown" }),
  );
  const agent = request.agent(app);
  const result = await agent
    .post(base)
    .send({
      action: "client",
      email: "c@x.test",
      ownerEmail: "o@x.test",
      password: "Password1",
      name: "Nome",
      lastName: "Teste",
    })
    .expect(201);
  expect(result.body).toEqual({ state: "created", poll: true });
  expect(result.headers["set-cookie"]).not.toContain(token);
  await agent
    .post(base + "/situacao")
    .send({})
    .expect(200, { status: "unknown" });
  await agent
    .post(base + "/revisao")
    .send({})
    .expect(200, { review: null });
  await agent
    .post(base + "/decidir")
    .send({ action: "approve", confirmed: true, nonce: token })
    .expect(403);
});
it("H029/032 só decide no POST confirmado da revisão e descarta HTML sem replay", async () => {
  const send = vi.fn(async (_url: unknown, init?: RequestInit) =>
    init?.method === "POST"
      ? new Response("<script>secret</script>")
      : Response.json({
          kind: "client_registration_review",
          tokenStatus: "pending",
          decisionEligible: true,
          clientEmail: "a@b.test",
          secret: token,
        }),
  );
  const { app } = fixture(send);
  const agent = request.agent(app);
  await agent
    .get("/publico/cadastro/cliente/revisao?token=" + token)
    .set("Host", "console.test")
    .expect(303)
    .expect("Location", "/app/?revisao=1");
  expect(send).not.toHaveBeenCalled();
  const review = await agent
    .post(base + "/revisao")
    .send({})
    .expect(200);
  expect(review.text).not.toContain(token);
  const nonce = (review.body as { review: { nonce: string } }).review.nonce;
  await agent
    .post(base + "/decidir")
    .send({ action: "approve", nonce })
    .expect(403);
  await agent
    .post(base + "/decidir")
    .send({ action: "approve", nonce, confirmed: true })
    .expect(200, { saved: true });
  await agent
    .post(base + "/decidir")
    .send({ action: "approve", nonce, confirmed: true })
    .expect(403);
  expect(send).toHaveBeenCalledTimes(2);
});
it("H008/009 reautentica o mesmo Client, descarta sessão temporária e não devolve o token após gravação", async () => {
  const data = {
    action: "write",
    email: "c@x.test",
    password: "password",
    agentId,
    clientToken: "value",
    confirmed: true,
  };
  const send = vi.fn(async () =>
    Response.json({ agentId, clientToken: "value", secret: "redacted" }),
  );
  const other = fixture(send, "wrong");
  await request(other.app).post(path).send(data).expect(403);
  expect(other.auth.logout).toHaveBeenCalled();
  const { app } = fixture(send);
  await request(app)
    .post(path)
    .send({ ...data, clientToken: " " })
    .expect(403);
  await request(app)
    .post(path)
    .send({ ...data, clientToken: "x".repeat(513) })
    .expect(403);
  expect(send).not.toHaveBeenCalled();
  await request(app).post(path).send(data).expect(200, { saved: true });
  await request(app)
    .post(path)
    .send({ action: "read", email: data.email, password: data.password, agentId, confirmed: true })
    .expect(200, { agentId, clientToken: "value" });
});
it("H007 informa só IDs conferidos após a saída e não presume sucesso pelo retorno geral", async () => {
  let removed = false;
  const { app } = fixture(async (url, init) => {
    if (init?.method === "DELETE") {
      removed = true;
      return Response.json({ message: "ok" });
    }
    const id = String(url).split("/").at(-1);
    return removed && id === agentId
      ? Response.json({ code: "AGENT_ACCESS_DENIED" }, { status: 403 })
      : Response.json({ agent: { agentId: id } });
  });
  await request(app)
    .post(path)
    .send({ action: "leave", agentIds: [agentId, clientId], confirmed: true })
    .expect(200, { removed: [agentId] });
});
it("H012 só aprova cadastro pendente uma vez e confere o estado no hub", async () => {
  let status = "pending";
  const { app } = fixture(async (url, init) => {
    if (init?.method === "POST") {
      expect(String(url)).toContain("/registration/approve");
      status = "active";
      return Response.json({});
    }
    return Response.json({
      client: { id: clientId, name: "Nome", status, userId: "owner", role: "client" },
    });
  });
  const url = "/api/gestao/clientes/" + clientId + "/decidir";
  const payload = { confirmed: true, action: "approve" };
  const cookie = "persona_gestao=" + token;
  await request(app)
    .post(url)
    .set("Cookie", cookie)
    .send(payload)
    .expect(200, { client: { id: clientId, status: "active", name: "Nome" } });
  await request(app).post(url).set("Cookie", cookie).send(payload).expect(403);
});
it("perfil bloqueia campos extras e não propaga dados privados do hub", async () => {
  const send = vi.fn(async () => Response.json({ token: "secret" }));
  const { app } = fixture(send);
  await request(app)
    .post("/api/admin/perfil")
    .send({ confirmed: true, name: "Teste", role: "admin" })
    .expect(403);
  expect(send).not.toHaveBeenCalled();
  await request(app)
    .post("/api/admin/perfil")
    .send({ confirmed: true, name: "Teste" })
    .expect(200, { saved: true });
});
it("R001/002/023 exigem descoberta, projetam o perfil e recusam outros métodos", async () => {
  const rpc = vi
    .fn<typeof clientRpc>()
    .mockImplementation(async (_o, _a, _id, method) =>
      method === "rpc.discover"
        ? { methods: [{ name: "agent.getProfile" }, { name: "sql.execute" }] }
        : { agent_id: agentId, profile_version: 4, profile: { name: "secret" } },
    );
  const { app } = fixture(vi.fn(), clientId, rpc);
  const url = path.replace("manutencao", "diagnostico");
  await request(app).post(url).send({ agentId, method: "sql.execute" }).expect(403);
  expect(rpc).not.toHaveBeenCalled();
  await request(app)
    .post(url)
    .send({ agentId, method: "rpc.discover" })
    .expect(200, { methods: ["agent.getProfile"] });
  await request(app).post(url).send({ agentId, method: "agent.getHealth" }).expect(403);
  await request(app)
    .post(url)
    .send({ agentId, method: "agent.getProfile" })
    .expect(200, { agent_id: agentId, profile_version: 4 });
});
it("Redis preserva circuito aberto e módulo opcional sem expor detalhes internos em 503", async () => {
  const skipped = { active: false, reason: "skipped", secret: token };
  const { app } = fixture(async () =>
    Response.json(
      {
        status: "degraded",
        modules: {
          adapter: skipped,
          socketRateLimit: skipped,
          restRateLimit: { active: false, reason: "circuit_open" },
          idempotency: skipped,
          agentEventStream: skipped,
        },
      },
      { status: 503 },
    ),
  );
  const result = await request(app)
    .get("/api/gestao/diagnostico/redis/modulos")
    .set("Cookie", "persona_gestao=" + token)
    .expect(200);
  expect(result.body).toMatchObject({
    available: false,
    modules: { adapter: { reason: "skipped" }, restRateLimit: { reason: "circuit_open" } },
  });
  expect(result.text).not.toContain(token);
});
it("recuperação não revela destinatário nem aceita o código como aprovação de cadastro", async () => {
  const send = vi.fn(async (url: unknown) => {
    const path = String(url);
    if (path.endsWith("request"))
      return Response.json({ email: "other@example.test" }, { status: 202 });
    if (path.endsWith("reset")) return new Response(null, { status: 204 });
    return Response.json({
      kind: "client_password_recovery_review",
      status: "pending",
      decisionEligible: true,
    });
  });
  const { app } = fixture(send);
  const agent = request.agent(app);
  await agent
    .post(base)
    .send({ action: "recover", email: "c@x.test" })
    .expect(202, { state: "accepted" });
  await agent
    .get("/publico/recuperacao/cliente/revisao?token=" + token)
    .set("Host", "console.test")
    .expect(303);
  const review = await agent
    .post(base + "/revisao")
    .send({})
    .expect(200);
  const nonce = (review.body as { review: { nonce: string } }).review.nonce;
  await agent
    .post(base + "/decidir")
    .send({ action: "approve", confirmed: true, nonce })
    .expect(403);
  await agent
    .post(base + "/decidir")
    .send({ action: "reset", newPassword: "Secret123", confirmed: true, nonce })
    .expect(200, { saved: true });
  expect(send).toHaveBeenCalledTimes(4);
});
it("foto só aceita uma imagem com tipo compatível, sem encaminhar o nome original", async () => {
  const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get("thumbnail")).toMatchObject({ name: "thumbnail.gif" });
    return Response.json({ secret: "redacted" });
  });
  const { app } = fixture(send);
  const path = "/api/admin/perfil/foto";
  await request(app)
    .post(path)
    .attach("thumbnail", Buffer.from("not-a-real-image"), "bad.gif")
    .expect(403);
  expect(send).not.toHaveBeenCalled();
  await request(app)
    .post(path)
    .attach(
      "thumbnail",
      Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
      "client.gif",
    )
    .expect(200, { saved: true });
  expect(send).toHaveBeenCalledOnce();
});

it("uma prévia de cliente da IA exige mesma sessão e efeito, revalida e consome antes de resposta incerta", async () => {
  const version = "1.123456789";
  const send = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method === "POST") throw Error("resposta perdida");
    return Response.json({
      client: { id: clientId, name: "Cliente", role: "client", status: "pending", userId: "owner" },
    });
  });
  const verify = vi.fn(async () => ({
    change: { clientId, action: "approve" as const },
    expectedVersion: version,
    until: Date.now() + 60000,
  }));
  const { app } = fixture(send, clientId, undefined, verify);
  const sid = "persona_gestao=" + token;
  const preview = () =>
    request(app)
      .post("/api/gestao/clientes/revisao")
      .set("Cookie", sid)
      .send({ review: "fixture" });
  const confirm = (action = "approve", cookie = sid) =>
    request(app)
      .post("/api/gestao/clientes/" + clientId + "/decidir")
      .set("Cookie", cookie)
      .send({ review: "fixture", action, confirmed: true });
  await confirm().expect(403);
  const before = await preview().expect(200);
  expect(before.body).toEqual({ clientId, action: "approve", expiresAt: expect.any(String) });
  await confirm("approve", "persona_gestao=" + "z".repeat(43)).expect(403);
  await confirm("reject").expect(403);
  await confirm().expect(403);
  expect(send.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  await preview().expect(200);
  await Promise.all([confirm().expect(403), confirm().expect(403)]);
  const writes = send.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[1]?.headers).toMatchObject({ "X-MCP-Expected-Version": version });
  expect(verify).toHaveBeenCalledTimes(4);
});

it("revogação da IA confronta o par, envia a data de aprovação e confere a remoção", async () => {
  const approvedAt = new Date().toISOString();
  let bound = true;
  const send = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method === "DELETE") {
      bound = false;
      return new Response(null, { status: 204 });
    }
    return Response.json({
      clients: bound ? [{ clientId, approvedAt }] : [],
      total: Number(bound),
      count: Number(bound),
      page: 1,
      pageSize: 50,
    });
  });
  const verify = vi.fn(async () => ({
    change: { clientId, agentId, action: "revoke" as const },
    expectedVersion: approvedAt,
    until: Date.now() + 60000,
  }));
  const { app } = fixture(send, clientId, undefined, verify);
  const sid = "persona_gestao=" + token;
  const preview = () =>
    request(app)
      .post("/api/gestao/clientes/revisao")
      .set("Cookie", sid)
      .send({ review: "fixture" });
  const confirm = (id: string) =>
    request(app)
      .post("/api/gestao/agentes/" + id + "/revogar")
      .set("Cookie", sid)
      .send({ review: "fixture", clientId, confirmed: true });
  await preview().expect(200);
  await confirm(clientId).expect(403);
  expect(bound).toBe(true);
  await preview().expect(200);
  await confirm(agentId).expect(200, { removed: true });
  expect(bound).toBe(false);
  const writes = send.mock.calls.filter(([, init]) => init?.method === "DELETE");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[1]?.headers).toMatchObject({ "X-MCP-Expected-Version": approvedAt });
});
