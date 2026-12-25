import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { expect, it } from "vitest";
import { z } from "zod";
import { composePersonaV2 } from "../../src/composition/compose-persona-v2.js";
import { testConfig } from "../../src/config/env.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import { loadGestaoI02HubFixture } from "../helpers/gestao-i02/app.js";
import { spawnGestaoI02Hub, type GestaoI02HubProcess } from "../helpers/gestao-i02/spawn-hub.js";

const origin = { Host: "mcp.fixture.test", Origin: "https://mcp.fixture.test" };
type Runtime = Awaited<ReturnType<typeof composePersonaV2>>;
async function login(
  runtime: Runtime,
  profile: "admin" | "gestao",
  email: string,
  password: string,
) {
  const browser = request(runtime.app);
  const response = await browser
    .post(`/api/${profile}/login`)
    .set(origin)
    .send({ email, password })
    .expect(200);
  const { csrfToken } = z.object({ csrfToken: z.string().min(1) }).parse(response.body);
  // SuperTest usa loopback HTTP. O navegador em produção encaminha o cookie Secure por HTTPS.
  const cookies = z.array(z.string()).min(1).parse(response.headers["set-cookie"]);
  const headers = { ...origin, "x-csrf-token": csrfToken, Cookie: cookies[0]!.split(";")[0]! };
  return {
    post: (path: string) => browser.post(path).set(headers),
    get: (path: string) => browser.get(path).set(headers),
  };
}

it("administração global com Hub e PostgreSQL exige consentimento, Admin e confirmação separada", async () => {
  const base = new URL(personaV2TestDatabaseUrl());
  const name = `gestao_global_${randomUUID().replaceAll("-", "")}_test`;
  const url = new URL("/" + name, base);
  const admin = new pg.Pool({ connectionString: new URL("/postgres", base).toString() });
  let created = false;
  let runtime: Runtime | undefined;
  let hub: GestaoI02HubProcess | undefined;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    await applyPersonaMigrations(url.toString());
    hub = await spawnGestaoI02Hub(true, true);
    const { cadastroManager, agentOwner, vendasOwnedId, tetoAgentId, password, matriz } =
      await loadGestaoI02HubFixture(hub.origin);
    const config = testConfig({
      DATABASE_URL: url.toString(),
      PLUG_SERVER_BASE_URL: hub.origin,
      PUBLIC_BASE_URL: origin.Origin,
      PERSONA_V2_MANAGEMENT_WEB: true,
      PERSONA_V2_MANAGEMENT_OWNER_READS: true,
      PERSONA_V2_MANAGEMENT_PREPARE: true,
    });

    runtime = await composePersonaV2(
      {
        ...config,
        PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS: {
          "https://chat.fixture.test/client": ["https://chat.fixture.test/cb"],
        },
      },
      { managementOAuthClient: { validate: async () => undefined } },
    );
    const manager = await login(runtime, "gestao", "admin-f09@fixture.test", password);
    const owner = await login(runtime, "gestao", agentOwner.email, password);
    await owner.get("/api/gestao/metricas").expect(403);
    await manager.get("/api/gestao/metricas").expect(200);
    await manager.get("/api/gestao/metricas/prometheus").expect(200);
    const catalog = await manager.get("/api/gestao/global/agentes?page=1").expect(200);
    expect(catalog.body).toMatchObject({ total: 2 });
    await manager.get("/api/gestao/usuarios/" + agentOwner.userId + "/agentes").expect(200);
    const issue = {
      attemptId: randomUUID(),
      name: "Admin global",
      agentIds: [vendasOwnedId, tetoAgentId],
      actions: [
        "consultar_catalogo_global",
        "listar_agentes_de_usuario",
        "preparar_desativacao_agente",
        "preparar_status_usuario",
        "consultar_metricas_do_hub",
      ],
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    await owner.post("/api/gestao/tokens").send(issue).expect(403);
    const issued = await manager.post("/api/gestao/tokens").send(issue).expect(201);
    const { bearer } = z.object({ bearer: z.string() }).parse(issued.body);
    const app = runtime.app;
    const rpc = (token: string, tool?: string, args: object = {}) =>
      request(app)
        .post(token === bearer ? "/mcp/gestao" : "/mcp/gestao/chatgpt")
        .set(origin)
        .set("Authorization", "Bearer " + token)
        .send({
          jsonrpc: "2.0",
          id: 1,
          method: tool ? "tools/call" : "tools/list",
          ...(tool ? { params: { name: tool, arguments: args } } : {}),
        })
        .expect(200);
    const tools = await rpc(bearer);
    expect(
      z.object({ result: z.object({ tools: z.array(z.unknown()) }) }).parse(tools.body).result
        .tools,
    ).toHaveLength(5);
    const metrics = await rpc(bearer, "consultar_metricas_do_hub");
    expect(metrics.text).not.toContain("prometheus");
    expect(metrics.body).toMatchObject({
      result: { structuredContent: { counters: { loginBlockedTotal: expect.any(Number) } } },
    });
    const byUser = await rpc(bearer, "listar_agentes_de_usuario", { userId: agentOwner.userId });
    expect(byUser.text).toContain(tetoAgentId);
    const ticket = z.object({
      result: z.object({ structuredContent: z.object({ review: z.string() }) }),
    });
    const records = await login(runtime, "gestao", cadastroManager.email, password);
    const issuedClients = await records
      .post("/api/gestao/tokens")
      .send({
        ...issue,
        name: "Cadastros",
        attemptId: randomUUID(),
        agentIds: [],
        actions: ["listar_meus_clientes", "consultar_meu_cliente", "preparar_manutencao_cliente"],
      })
      .expect(201);
    const personal = z.object({ bearer: z.string() }).parse(issuedClients.body).bearer;
    const callClient = (name: string, args: object) =>
      request(app)
        .post("/mcp/gestao")
        .set(origin)
        .set("Authorization", "Bearer " + personal)
        .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
        .expect(200);
    const results = await callClient("listar_meus_clientes", {});
    expect(results.text).toContain(matriz.clientId);
    expect(results.text).not.toContain(matriz.email);
    for (const action of ["blocked", "active"]) {
      const clientId = matriz.clientId;
      const proposal = await callClient("preparar_manutencao_cliente", { clientId, action });
      const { review } = ticket.parse(proposal.body).result.structuredContent;
      await owner.post("/api/gestao/clientes/revisao").send({ review }).expect(403);
      const preview = await records
        .post("/api/gestao/clientes/revisao")
        .send({ review })
        .expect(200);
      expect(preview.body).toMatchObject({ action, clientId });
      const change = () =>
        records
          .post("/api/gestao/clientes/" + clientId + "/decidir")
          .send({ review, action, confirmed: true });
      await change().expect(200);
      await change().expect(403);
    }
    const confirm = async (review: string) => {
      const preview = await manager.post("/api/gestao/global/previa").send({ review }).expect(200);
      const body = z.object({ ticket: z.uuid() }).parse(preview.body);
      await manager
        .post("/api/gestao/global/confirmar")
        .send({ ...body, confirmed: true })
        .expect(200);
      await manager
        .post("/api/gestao/global/confirmar")
        .send({ ...body, confirmed: true })
        .expect(403);
    };
    for (const status of ["blocked", "active"]) {
      const change = await rpc(bearer, "preparar_status_usuario", {
        userId: cadastroManager.userId,
        status,
      });
      await confirm(ticket.parse(change.body).result.structuredContent.review);
    }
    const oauthRoot = "/oauth/gestao";
    const browser = request(runtime.app);
    const verifier = "v".repeat(43);
    const application = {
      client_id: "https://chat.fixture.test/client",
      redirect_uri: "https://chat.fixture.test/cb",
      resource: origin.Origin + "/mcp/gestao/chatgpt",
    };
    const begin = await browser
      .get(oauthRoot + "/authorize")
      .set(origin)
      .query({
        ...application,
        scope: "se7e:gestao",
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      })
      .expect(200);
    const nonce = z.array(z.string()).min(1).parse(begin.headers["set-cookie"])[0]!.split(";")[0]!;
    const form = (html: string) => ({
      transaction: z.string().parse(/name="transaction" value="([^"]+)"/.exec(html)?.[1]),
      csrf: z.string().parse(/name="csrf" value="([^"]+)"/.exec(html)?.[1]),
    });
    const authenticate = await browser
      .post(oauthRoot + "/authenticate")
      .set(origin)
      .set("Cookie", nonce)
      .type("form")
      .send({ ...form(begin.text), token: bearer })
      .expect(200);
    expect(authenticate.text).not.toContain(bearer);
    const consent = await browser
      .post(oauthRoot + "/consent")
      .set(origin)
      .set("Cookie", nonce)
      .type("form")
      .send({
        ...form(authenticate.text),
        confirmed: "yes",
        actions: ["consultar_catalogo_global", "preparar_desativacao_agente"],
        agentIds: vendasOwnedId,
      })
      .expect(303);
    const code = new URL(z.string().parse(consent.headers.location)).searchParams.get("code");
    const oauthToken = await browser
      .post(oauthRoot + "/token")
      .set(origin)
      .type("form")
      .send({ ...application, grant_type: "authorization_code", code, code_verifier: verifier })
      .expect(200);
    const access = z.object({ access_token: z.string() }).parse(oauthToken.body).access_token;

    expect((await rpc(access)).body).toMatchObject({
      result: {
        tools: [{ name: "consultar_catalogo_global" }, { name: "preparar_desativacao_agente" }],
      },
    });
    const allowed = await rpc(access, "consultar_catalogo_global");
    expect(allowed.text).not.toContain(tetoAgentId);
    const proposed = await rpc(access, "preparar_desativacao_agente", { agentId: vendasOwnedId });
    await confirm(ticket.parse(proposed.body).result.structuredContent.review);
    expect((await rpc(access, "consultar_catalogo_global")).body).toMatchObject({
      result: { structuredContent: { items: [{ agentId: vendasOwnedId, status: "inactive" }] } },
    });
  } finally {
    try {
      await runtime?.close();
    } finally {
      try {
        await hub?.close();
      } finally {
        try {
          if (created) await admin.query(`DROP DATABASE "${name}"`);
        } finally {
          await admin.end();
        }
      }
    }
  }
});
