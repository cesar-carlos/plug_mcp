import { parseMcpPayload, toolJson } from "../helpers/mcp-rpc.js";
import { HubManagementGrants } from "../../src/infrastructure/plug-server/gestao-grants.adapter.js";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { expect, it } from "vitest";
import { z } from "zod";
import { GESTAO_FONTE_PATHS } from "../../src/application/persona-v2/gestao-fonte-rotas.js";
import { GESTAO_PEDIDOS_PATHS } from "../../src/application/persona-v2/gestao-pedidos-rotas.js";
import { composePersonaV2 } from "../../src/composition/compose-persona-v2.js";
import { testConfig } from "../../src/config/env.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import { loadGestaoI02HubFixture } from "../helpers/gestao-i02/app.js";
import { spawnGestaoI02Hub, type GestaoI02HubProcess } from "../helpers/gestao-i02/spawn-hub.js";

const origin = { Host: "mcp.fixture.test", Origin: "https://mcp.fixture.test" };
type Runtime = Awaited<ReturnType<typeof composePersonaV2>>;
async function personaAccess(
  app: Runtime["app"],
  bearer: string,
  grants: string[],
  agentId: string,
) {
  const oauthRoot = "/oauth/persona-v2";
  const browser = request(app);
  const verifier = "v".repeat(43);
  const application = {
    client_id: "https://chat.fixture.test/client",
    redirect_uri: "https://chat.fixture.test/cb",
    resource: origin.Origin + "/mcp/chatgpt",
  };
  const begin = await browser
    .get(oauthRoot + "/authorize")
    .set(origin)
    .query({
      ...application,
      scope: "se7e:persona",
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
      clientManagement: grants.flatMap((id) => [
        id + ":conta",
        id + ":consultar",
        id + ":" + agentId,
      ]),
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
  return access;
}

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

it("gestão web com hub e PostgreSQL preserva a fonte aprovada e o recibo após reinício do MCP", () =>
  runWebScenario("owner"));
it("Matriz confirma a base de Filial Sul somente após autorização pela sessão da filial", () =>
  runWebScenario("additional"));
async function runWebScenario(scenario: "owner" | "additional") {
  const base = new URL(personaV2TestDatabaseUrl());
  const name = `gestao_web_${randomUUID().replaceAll("-", "")}_test`;
  const url = new URL("/" + name, base);
  const admin = new pg.Pool({ connectionString: new URL("/postgres", base).toString() });
  let created = false;
  let runtime: Runtime | undefined;
  let hub: GestaoI02HubProcess | undefined;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    await applyPersonaMigrations(url.toString());
    hub = await spawnGestaoI02Hub(true);
    const { matriz, filialSul, agentOwner, vendasOwnedId, tetoAgentId, password } =
      await loadGestaoI02HubFixture(hub.origin);
    const config = testConfig({
      DATABASE_URL: url.toString(),
      PLUG_SERVER_BASE_URL: hub.origin,
      PUBLIC_BASE_URL: origin.Origin,
      PERSONA_V2_MANAGEMENT_WEB: true,
      PERSONA_V2_MANAGEMENT_OWNER_READS: true,
    });
    const clientToken = "fixture-token-sentinel";
    let proofs = 0;
    const start = (enabled = true, published = false) =>
      composePersonaV2(
        {
          ...config,
          PERSONA_V2_MANAGEMENT_ACTIONS: published
            ? [
                {
                  agentId: vendasOwnedId,
                  clientId: filialSul.clientId,
                  label: "Inventário",
                  actionId: "inventario",
                  definitionHash: "b".repeat(64),
                },
              ]
            : [],
          PERSONA_V2_OAUTH_ENABLED: true,
          PERSONA_V2_OAUTH_CLIENTS: {
            "https://chat.fixture.test/client": ["https://chat.fixture.test/cb"],
          },
          PERSONA_V2_MANAGEMENT_OWNER_READS: enabled,
          PERSONA_V2_MANAGEMENT_PREPARE: enabled,
          PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS: enabled
            ? { "https://chat.fixture.test/client": ["https://chat.fixture.test/cb"] }
            : {},
        },
        {
          oauthClient: { validate: async () => undefined },
          managementOAuthClient: { validate: async () => undefined },
          sourceVerifier: {
            async verify(input) {
              if (
                input.agentId !== vendasOwnedId ||
                input.email !== filialSul.email ||
                input.clientToken !== clientToken ||
                input.password !== password ||
                input.expectedClientId !== filialSul.clientId
              )
                throw new Error("Prova solicitada para outra conta ou agente.");
              proofs++;
              return {
                clientId: filialSul.clientId,
                active: true,
                dialect: "mssql",
                database: "vendas_sul",
                identityHash:
                  scenario === "additional" && proofs === 2 ? "a".repeat(64) : "f".repeat(64),
                verifiedAt: new Date().toISOString(),
              };
            },
          },
        },
      );
    if (scenario === "additional") {
      runtime = await start();
      const client = await login(runtime, "admin", filialSul.email, password);
      const asked = await client
        .post(GESTAO_PEDIDOS_PATHS.pedidos(filialSul.clientId))
        .send({
          attemptId: randomUUID(),
          agentId: vendasOwnedId,
          action: "request",
          requestId: null,
          expectedRevision: null,
        })
        .expect(200);
      expect(asked.body).toMatchObject({ status: "confirmed" });
      const owner = await login(runtime, "gestao", agentOwner.email, password);
      const inbox = await owner.get(GESTAO_PEDIDOS_PATHS.inbox).expect(200);
      const { items } = z
        .object({
          items: z.array(
            z.object({
              agentId: z.string(),
              requestId: z.string(),
              revision: z.number(),
              publicRoundRef: z.string(),
              status: z.string(),
            }),
          ),
        })
        .parse(inbox.body);
      const pending = items.find(
        (item) => item.agentId === vendasOwnedId && item.status === "pending",
      );
      if (!pending) throw new Error("Pedido não chegou ao proprietário.");
      const approved = await owner
        .post(GESTAO_PEDIDOS_PATHS.decisao(pending.requestId))
        .send({
          attemptId: randomUUID(),
          expectedRevision: pending.revision,
          decision: "approve",
          publicRoundRef: pending.publicRoundRef,
        })
        .expect(200);
      expect(approved.body).toMatchObject({ status: "confirmed" });
      const resumed = client;
      const target = { agentId: vendasOwnedId, requestId: pending.requestId };
      const startSetup = "iniciar_cadastro_fonte";
      const permissions = {
        sourceIds: [],
        skills: [],
        externalOperationIds: [],
        administrative: [],
      };
      const primary = {
        tokenVersion: 1,
        accountLinkVersion: 1,
        actions: ["consultar"],
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      };
      // Matriz owns the persona. Only Filial Sul can authorize its own credential.
      const matrix = await login(runtime, "admin", matriz.email, password);
      const registration = await matrix
        .post("/api/admin/personas")
        .send({ name: "Compras Matriz", specialty: "Compras", instructions: "" })
        .expect(201);
      const matrixPersona = z
        .object({ persona: z.object({ id: z.uuid() }) })
        .parse(registration.body).persona;
      const matrixPath = "/api/admin/personas/" + matrixPersona.id;
      await matrix
        .post(matrixPath + "/delegation/create")
        .send({ expectedVersion: 0, administrative: ["gerenciar_fontes"] })
        .expect(200);
      const matrixToken = z.object({ tokenId: z.uuid(), bearer: z.string() }).parse(
        (
          await matrix
            .post(matrixPath + "/tokens")
            .send({
              name: "Multicliente",
              permissions: { ...permissions, administrative: ["gerenciar_fontes"] },
              delegation: permissions,
              expiresAt: null,
            })
            .expect(201)
        ).body,
      );
      const linkedSource = await matrix
        .post("/api/admin/contas/autenticar")
        .send({ email: filialSul.email, password })
        .expect(200);
      const sourceRef = z
        .object({ contas: z.tuple([z.object({ accountRef: z.string() })]) })
        .parse(linkedSource.body).contas[0].accountRef;
      const matrixLink = randomUUID();
      await matrix
        .post(matrixPath + "/contas")
        .send({ attemptId: matrixLink, accountRef: sourceRef })
        .expect(201);
      await matrix
        .post(matrixPath + "/contas/permissoes")
        .send({
          ...primary,
          tokenId: matrixToken.tokenId,
          accountRef: sourceRef,
          accountLinkId: matrixLink,
          agentIds: [vendasOwnedId],
          attemptId: randomUUID(),
        })
        .expect(201);
      const matrixSetup = z
        .object({ url: z.url(), resultRef: z.uuid() })
        .parse(
          await invokeSetup(
            runtime.app,
            startSetup,
            { ...target, accountRef: matrixLink },
            matrixToken.bearer,
          ),
        );
      const matrixUrl = new URL(matrixSetup.url);
      const inviteForm = await matrix.get(matrixUrl.pathname).expect(200);
      expect(inviteForm.text).toContain("Solicitar autorização ao titular");
      expect(inviteForm.text).not.toContain("clientToken");
      expect(inviteForm.text).not.toContain(filialSul.clientId);
      const invite = {
        csrf: matrixUrl.hash.slice(1),
        ownerEmail: matriz.email,
        ownerPassword: password,
        confirmed: "invite",
        name: "Compras Sul",
        purpose: "Compras",
        environment: "teste",
        agentId: vendasOwnedId,
        dialect: "mssql",
      };
      await matrix
        .post(matrixUrl.pathname)
        .type("form")
        .send({ ...invite, clientToken })
        .expect(400);
      await matrix
        .post(matrixUrl.pathname)
        .type("form")
        .send({ ...invite, agentId: tetoAgentId })
        .expect(400);
      await matrix.post(matrixUrl.pathname).type("form").send(invite).expect(200);
      await matrix.post(matrixUrl.pathname).type("form").send(invite).expect(400);
      const incoming = "/api/admin/contas/contribuicoes";
      const invitations = await resumed.get(incoming).expect(200);
      const { id } = z
        .object({
          items: z.tuple([
            z.object({
              id: z.uuid(),
              role: z.literal("source"),
              personaId: z.literal(matrixPersona.id),
            }),
          ]),
        })
        .parse(invitations.body).items[0];
      const authorize = {
        id,
        step: "authorize",
        email: filialSul.email,
        password,
        clientToken,
        confirmed: true,
      };
      await matrix.post(incoming).send(authorize).expect(403);
      await resumed
        .post(incoming)
        .send({ ...authorize, confirmed: false })
        .expect(400);
      await resumed.post(incoming).send(authorize).expect(200, { authorized: true });
      await resumed.post(incoming).send(authorize).expect(403);
      const matrixPreview = await matrix.get(incoming).expect(200);
      for (const secret of [clientToken, password, filialSul.email, matrixToken.bearer])
        expect(matrixPreview.text).not.toContain(secret);
      const { review: matrixReview } = z
        .object({
          items: z.tuple([
            z.object({
              review: z.uuid(),
              role: z.literal("owner"),
              database: z.literal("vendas_sul"),
            }),
          ]),
        })
        .parse(matrixPreview.body).items[0];
      await matrix.get(matrixPath + "/fontes").expect(200, { fontes: [] });
      const confirm = { id, step: "confirm", review: matrixReview, confirmed: true };
      await resumed.post(incoming).send(confirm).expect(403);
      await matrix
        .post(incoming)
        .send({ ...confirm, review: randomUUID() })
        .expect(403);
      // The second proof points at another physical source despite the same name.
      await matrix.post(incoming).send(confirm).expect(409);
      await matrix.get(matrixPath + "/fontes").expect(200, { fontes: [] });
      await matrix.post(incoming).send(confirm).expect(403);
      await matrix.post(matrixUrl.pathname).type("form").send(invite).expect(200);
      const fresh = z
        .object({ items: z.tuple([z.object({ id: z.uuid() })]) })
        .parse((await resumed.get(incoming).expect(200)).body).items[0];
      expect(fresh.id).not.toBe(id);
      await resumed
        .post(incoming)
        .send({ ...authorize, id: fresh.id })
        .expect(200);
      const next = z
        .object({ items: z.tuple([z.object({ review: z.uuid() })]) })
        .parse((await matrix.get(incoming).expect(200)).body).items[0];
      const accepted = { ...confirm, id: fresh.id, review: next.review };
      const matrixSaved = z
        .object({ sourceId: z.uuid() })
        .parse((await matrix.post(incoming).send(accepted).expect(200)).body);
      await matrix.post(incoming).send(accepted).expect(403);
      await matrix.post(matrixUrl.pathname).type("form").send(invite).expect(400);
      expect(
        await invokeSetup(
          runtime.app,
          "consultar_resultado_cadastro_fonte",
          { resultRef: matrixSetup.resultRef },
          matrixToken.bearer,
        ),
      ).toMatchObject({ status: "committed", sourceId: matrixSaved.sourceId, granted: false });
      expect((await matrix.get(matrixPath + "/fontes").expect(200)).body).toMatchObject({
        fontes: [{ id: matrixSaved.sourceId, database: "vendas_sul", agentId: vendasOwnedId }],
      });
      await resumed.get(matrixPath + "/fontes").expect(403);
      expect(proofs).toBe(4);
      const linkGrant = await owner
        .post("/api/gestao/tokens")
        .send({
          name: "Gestão dos vínculos",
          attemptId: randomUUID(),
          agentIds: [vendasOwnedId],
          actions: ["listar_clientes_do_agente", "preparar_revogacao_acesso"],
          expiresAt: primary.expiresAt,
        })
        .expect(201);
      const linkBearer = z.object({ bearer: z.string() }).parse(linkGrant.body).bearer;
      const app = runtime.app;
      const links = (name: string, args: object) =>
        request(app)
          .post("/mcp/gestao")
          .set(origin)
          .set("Authorization", "Bearer " + linkBearer)
          .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
          .expect(200);
      const list = () => links("listar_clientes_do_agente", { agentId: vendasOwnedId });
      const before = await list();
      expect(before.text).toContain(filialSul.clientId);
      expect(before.text).not.toContain(filialSul.email);
      const proposal = await links("preparar_revogacao_acesso", {
        agentId: vendasOwnedId,
        clientId: filialSul.clientId,
      });
      const { review } = z
        .object({ result: z.object({ structuredContent: z.object({ review: z.string() }) }) })
        .parse(proposal.body).result.structuredContent;
      await owner.post("/api/gestao/clientes/revisao").send({ review }).expect(200);
      expect((await list()).text).toContain(filialSul.clientId);
      const revoke = () =>
        owner
          .post("/api/gestao/agentes/" + vendasOwnedId + "/revogar")
          .send({ confirmed: true, clientId: filialSul.clientId, review });
      await revoke().expect(200);
      await revoke().expect(403);
      expect((await list()).body).toMatchObject({ result: { structuredContent: { items: [] } } });
      expect((await matrix.get(matrixPath + "/fontes").expect(200)).body).toMatchObject({
        fontes: [{ id: matrixSaved.sourceId }],
      });
      return;
    }
    runtime = await start(false);
    await request(runtime.app)
      .get("/api/gestao/disponibilidade")
      .set(origin)
      .expect(200, { available: true, personaAccounts: true, ownerTokens: false });
    await request(runtime.app).post("/mcp/gestao").set(origin).send({}).expect(404);
    await runtime.close();
    runtime = undefined;
    runtime = await start();
    await request(runtime.app).get("/api/gestao/disponibilidade").set(origin).expect(200, {
      available: true,
      personaAccounts: true,
      ownerPrepareDecision: true,
      ownerOAuth: true,
      ownerTokens: true,
      ownerReadOnly: true,
    });
    const metadata = await request(runtime.app)
      .get("/.well-known/oauth-protected-resource/mcp/gestao/chatgpt")
      .set(origin)
      .expect(200);
    expect(metadata.body).toMatchObject({
      resource: origin.Origin + "/mcp/gestao/chatgpt",
      scopes_supported: ["se7e:gestao"],
    });
    const client = await login(runtime, "admin", filialSul.email, password);
    const createdPersona = await client
      .post("/api/admin/personas")
      .send({ name: "Vendas Sul", specialty: "Pedidos", instructions: "" })
      .expect(201);
    const {
      persona: { id: personaId },
    } = z.object({ persona: z.object({ id: z.uuid() }) }).parse(createdPersona.body);
    const accounts = "/api/admin/personas/" + personaId + "/contas";
    const other = await login(runtime, "admin", matriz.email, password);
    await other.get(accounts).expect(403);
    await client
      .post(accounts)
      .send({ attemptId: randomUUID(), accountRef: filialSul.clientId })
      .expect(201);
    await other
      .post(accounts + "/acoes")
      .send({ accountRef: matriz.clientId, step: "list" })
      .expect(403);
    await client
      .post(accounts + "/acoes")
      .send({ accountRef: filialSul.clientId, step: "list" })
      .expect(200, { actions: [] });
    await client.get("/api/admin/dispositivos/push-key").expect(200);
    const currentClient = await client.get("/api/admin/sessao").expect(200);
    expect(currentClient.body).toMatchObject({
      actor: { id: filialSul.clientId, kind: "client" },
      capabilities: expect.arrayContaining(["F05", "F06"]),
    });
    for (const attachment of [false, true]) {
      const preview = await client
        .post("/api/admin/eventos/previa")
        .send({ status: "maintenance", attachment })
        .expect(200);
      const intent = z.object({ attemptId: z.uuid() }).parse(preview.body);
      const proof = { ...intent, confirmed: true };
      await other.post("/api/admin/eventos/publicar").send(proof).expect(403);
      // This isolated hub has no Socket consumers. A 202 confirms emission only.
      const receipt = { eventName: "client:custom.status.changed", localRecipients: 0 };
      await client.post("/api/admin/eventos/publicar").send(proof).expect(200, receipt);
      await client.post("/api/admin/eventos/publicar").send(proof).expect(403);
      await client.post("/api/admin/eventos/conferir").send(intent).expect(200, receipt);
    }
    const additional = await client
      .post("/api/admin/contas/autenticar")
      .send({ email: matriz.email, password })
      .expect(200);
    const {
      contas: [binding],
    } = z
      .object({
        contas: z.tuple([
          z.object({ accountRef: z.string(), clientId: z.literal(matriz.clientId) }),
        ]),
      })
      .parse(additional.body);
    const intent = { attemptId: randomUUID(), accountRef: binding.accountRef };
    await client
      .post(accounts)
      .send({ ...intent, hubClientId: matriz.clientId })
      .expect(400);
    await client.post(accounts).send(intent).expect(201);
    const both = await client.get(accounts).expect(200);
    expect(both.body).toMatchObject({
      contas: [
        { hubClientId: filialSul.clientId },
        { hubClientId: matriz.clientId, id: intent.attemptId, version: 1 },
      ],
    });
    expect(JSON.stringify(both.body)).not.toContain(binding.accountRef);

    const permissions = { sourceIds: [], skills: [], externalOperationIds: [], administrative: [] };
    const consumer = z.object({ tokenId: z.uuid(), bearer: z.string() }).parse(
      (
        await client
          .post("/api/admin/personas/" + personaId + "/tokens")
          .send({ name: "Operador Sul", permissions, delegation: permissions, expiresAt: null })
          .expect(201)
      ).body,
    );
    const accessPath = accounts + "/permissoes";
    const subject = { tokenId: consumer.tokenId, tokenVersion: 1 };
    const grant = {
      ...subject,
      accountLinkId: intent.attemptId,
      accountLinkVersion: 1,
      accountRef: binding.accountRef,
      actions: ["consultar", "solicitar"],
      agentIds: [tetoAgentId],
      attemptId: randomUUID(),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    await other.get(accessPath).expect(403);
    await client
      .post(accessPath)
      .send({ ...grant, tokenVersion: 2 })
      .expect(403);
    await client
      .post(accessPath)
      .send({ ...grant, actions: ["consultar", "solicitar_ids_novos"] })
      .expect(400);
    await client
      .post(accessPath)
      .send({ ...grant, accountRef: filialSul.clientId })
      .expect(403);
    await client.post(accessPath).send(grant).expect(201, { id: grant.attemptId });
    await client.post(accessPath).send(grant).expect(409);
    const primaryLink = z.object({ contas: z.array(z.object({ id: z.uuid() })) }).parse(both.body)
      .contas[0]!.id;
    const primary = {
      ...grant,
      accountLinkId: primaryLink,
      accountRef: filialSul.clientId,
      actions: ["consultar"],
      attemptId: randomUUID(),
    };
    await client.post(accessPath).send(primary).expect(201);
    const view = await client.get(accessPath).expect(200);
    expect(view.body).toMatchObject({
      tokens: [
        { id: consumer.tokenId, grants: [{ id: grant.attemptId }, { id: primary.attemptId }] },
      ],
    });
    expect(view.text).not.toMatch(/mgv1_|proof|hubAccessToken/);
    const app = runtime.app;
    const call = (name: string, args: object = {}) =>
      request(app)
        .post("/mcp")
        .set(origin)
        .set("Authorization", "Bearer " + consumer.bearer)
        .set("Accept", "application/json, text/event-stream")
        .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
        .expect(200);
    const oauthAccess = await personaAccess(
      app,
      consumer.bearer,
      [grant.attemptId, primary.attemptId],
      tetoAgentId,
    );
    const fromConnection = (name?: string) =>
      request(app)
        .post("/mcp/chatgpt")
        .set(origin)
        .set("Authorization", "Bearer " + oauthAccess)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 1,
          method: name ? "tools/call" : "tools/list",
          ...(name ? { params: { name, arguments: {} } } : {}),
        })
        .expect(200);
    const authorized = "listar_contas_autorizadas";
    expect((await fromConnection()).text).not.toContain("solicitar_acesso_agente");
    const accountsViaOAuth = await fromConnection(authorized);
    expect(accountsViaOAuth.text).toContain(primaryLink);
    expect(accountsViaOAuth.text).toContain(intent.attemptId);
    const listed = await call("listar_contas_autorizadas");
    expect(listed.text).toContain(primaryLink);
    expect(listed.text).toContain(intent.attemptId);
    expect(listed.text).not.toContain("mgv1_");
    const operation = {
      accountRef: intent.attemptId,
      agentId: tetoAgentId,
      attemptId: randomUUID(),
    };
    const submit = "solicitar_acesso_agente";
    expect(
      parseMcpPayload(await call(submit, { ...operation, accountRef: primaryLink })),
    ).toMatchObject({
      result: { isError: true },
    });
    expect(
      parseMcpPayload(await call(submit, { ...operation, agentId: vendasOwnedId })),
    ).toMatchObject({
      result: { isError: true },
    });
    expect((await call(submit, operation)).text).toContain("pending");
    expect((await call(submit, operation)).text).toContain("lost_response");
    expect(
      (await call("consultar_pedidos_de_acesso", { accountRef: intent.attemptId })).text,
    ).toContain(tetoAgentId);
    const unlink = accounts + "/" + intent.attemptId + "/desvincular";
    await other.post(unlink).send({ expectedVersion: 1 }).expect(403);
    await client.post(unlink).send({ expectedVersion: 2 }).expect(409);
    await client.post(unlink).send({ expectedVersion: 1 }).expect(204);
    await client.post(accounts).send(intent).expect(409);
    expect((await client.get(accounts).expect(200)).body).toMatchObject({
      contas: [{ hubClientId: filialSul.clientId }],
    });
    const afterUnlink = await fromConnection(authorized);
    expect(afterUnlink.text).toContain(primaryLink);
    expect(afterUnlink.text).not.toContain(intent.attemptId);
    const remaining = await call("listar_contas_autorizadas");
    expect(remaining.text).toContain(primaryLink);
    expect(remaining.text).not.toContain(intent.attemptId);
    const revoke = accessPath + "/" + primary.attemptId + "/revogar";
    await other.post(revoke).send(subject).expect(403);
    await client.post(revoke).send(subject).expect(204);
    await client.post(revoke).send(subject).expect(409);
    expect((await client.get(accessPath).expect(200)).body).toMatchObject({
      tokens: [{ grants: [] }],
    });
    const extended = {
      ...primary,
      attemptId: randomUUID(),
      actions: ["consultar", "solicitar", "solicitar_ids_novos"],
      agentIds: [vendasOwnedId],
    };
    await client.post(accessPath).send(extended).expect(201);
    expect((await fromConnection()).text).not.toContain(authorized);
    const firstRequest = { accountRef: primaryLink, agentId: tetoAgentId, attemptId: randomUUID() };
    expect((await call(submit, firstRequest)).text).toContain("pending");
    const statusTool = "consultar_pedidos_de_acesso";
    expect((await call(statusTool, firstRequest)).text).toContain("pending");
    expect(
      (await call(statusTool, { ...firstRequest, attemptId: randomUUID() })).text,
    ).not.toContain("pending");
    expect((await call(statusTool, { accountRef: primaryLink })).text).not.toContain(tetoAgentId);
    await client
      .post(accessPath + "/" + extended.attemptId + "/revogar")
      .send(subject)
      .expect(204);
    const asked = await client
      .post(GESTAO_PEDIDOS_PATHS.pedidos(filialSul.clientId))
      .send({
        attemptId: randomUUID(),
        agentId: vendasOwnedId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      })
      .expect(200);
    expect(asked.body).toMatchObject({ status: "confirmed" });
    const owner = await login(runtime, "gestao", agentOwner.email, password);
    const installation = await owner
      .get("/api/gestao/instalacao/" + vendasOwnedId + "/registro")
      .expect(200);
    expect(installation.body).toEqual({
      agentId: vendasOwnedId,
      installationVersion: expect.any(Number),
    });
    const inbox = await owner.get(GESTAO_PEDIDOS_PATHS.inbox).expect(200);
    const { items } = z
      .object({
        items: z.array(
          z.object({
            agentId: z.string(),
            requestId: z.string(),
            revision: z.number(),
            publicRoundRef: z.string(),
            status: z.string(),
          }),
        ),
      })
      .parse(inbox.body);
    const pending = items.find(
      (item) => item.agentId === vendasOwnedId && item.status === "pending",
    );
    if (!pending) throw new Error("Pedido não chegou ao proprietário.");
    const issue = {
      attemptId: randomUUID(),
      name: "Leitura gestão",
      actions: [
        "listar_solicitacoes_recebidas",
        "listar_meus_agentes",
        "preparar_decisao_de_acesso",
      ],
      agentIds: [vendasOwnedId],
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    const endpoint = "/api/gestao/tokens";
    const rpc = (
      app: Runtime["app"],
      token: string,
      method: string,
      name?: string,
      args: object = {},
    ) =>
      request(app)
        .post("/mcp/gestao")
        .set(origin)
        .set("Authorization", "Bearer " + token)
        .send({
          jsonrpc: "2.0",
          id: 1,
          method,
          ...(name ? { params: { name, arguments: args } } : {}),
        });
    await owner
      .post(endpoint)
      .send({ ...issue, actions: ["preparar_decisao_de_acesso"] })
      .expect(400);
    const issued = await owner.post(endpoint).send(issue).expect(201);
    const { tokenId, bearer } = z
      .object({ tokenId: z.uuid(), bearer: z.string().length(43) })
      .parse(issued.body);
    await rpc(runtime.app, agentOwner.accessToken, "tools/list").expect(401);
    const tools = await rpc(runtime.app, bearer, "tools/list").expect(200);
    expect(tools.body).toMatchObject({
      result: {
        tools: [
          { name: "listar_meus_agentes" },
          { name: "listar_solicitacoes_recebidas" },
          { name: "preparar_decisao_de_acesso" },
        ],
      },
    });
    const requests = await rpc(
      runtime.app,
      bearer,
      "tools/call",
      "listar_solicitacoes_recebidas",
    ).expect(200);
    expect(requests.body).toMatchObject({
      result: {
        structuredContent: {
          items: [{ agentId: vendasOwnedId, requestId: pending.requestId, estado: "pending" }],
        },
      },
    });
    await owner.get("/api/gestao/oauth/conexoes").expect(200);
    await request(runtime.app)
      .post("/mcp/gestao/chatgpt")
      .set(origin)
      .set("Authorization", "Bearer " + bearer)
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      .expect(401);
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
    expect(authenticate.text).toContain('name="actions" value="preparar_decisao_de_acesso">');
    await browser
      .post(oauthRoot + "/consent")
      .set(origin)
      .set("Cookie", nonce)
      .type("form")
      .send({
        ...form(authenticate.text),
        confirmed: "yes",
        actions: "preparar_decisao_de_acesso",
        agentIds: vendasOwnedId,
      })
      .expect(400);
    const consent = await browser
      .post(oauthRoot + "/consent")
      .set(origin)
      .set("Cookie", nonce)
      .type("form")
      .send({
        ...form(authenticate.text),
        confirmed: "yes",
        actions: ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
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
    const delegated = (app: Runtime["app"]) =>
      request(app)
        .post("/mcp/gestao/chatgpt")
        .set(origin)
        .set("Authorization", "Bearer " + access)
        .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect((await delegated(runtime.app).expect(200)).body).toMatchObject({
      result: {
        tools: [{ name: "listar_solicitacoes_recebidas" }, { name: "preparar_decisao_de_acesso" }],
      },
    });
    await rpc(runtime.app, access, "tools/list").expect(401);
    const prepared = await rpc(runtime.app, bearer, "tools/call", "preparar_decisao_de_acesso", {
      requestId: pending.requestId,
      expectedRevision: pending.revision,
    }).expect(200);
    const link = z.object({ result: z.object({ structuredContent: z.object({ url: z.url() }) }) });
    const manualLink = link.parse(prepared.body).result.structuredContent.url;
    expect(manualLink).not.toContain(bearer);
    const delegatedReview = await request(runtime.app)
      .post("/mcp/gestao/chatgpt")
      .set(origin)
      .set("Authorization", "Bearer " + access)
      .send({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: pending.requestId, expectedRevision: pending.revision },
        },
      })
      .expect(200);
    const href = link.parse(delegatedReview.body).result.structuredContent.url;
    expect(href).not.toContain(access);
    expect(href).not.toBe(manualLink);
    const review = z
      .string()
      .min(20)
      .parse(new URLSearchParams(new URL(href).hash.split("?")[1]).get("review"));
    expect(href).not.toContain(bearer);
    expect((await owner.get(GESTAO_PEDIDOS_PATHS.inbox)).body).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ requestId: pending.requestId, status: "pending" }),
      ]),
    });
    const approved = await owner
      .post(GESTAO_PEDIDOS_PATHS.decisao(pending.requestId))
      .send({
        attemptId: randomUUID(),
        expectedRevision: pending.revision,
        decision: "approve",
        review,
        publicRoundRef: pending.publicRoundRef,
      })
      .expect(200);
    expect(approved.body).toMatchObject({ status: "confirmed" });
    const linked = await client.get(GESTAO_PEDIDOS_PATHS.agentes(filialSul.clientId)).expect(200);
    expect(linked.body).toMatchObject({
      agentes: expect.arrayContaining([
        expect.objectContaining({ agentId: vendasOwnedId, accessStatus: "approved" }),
      ]),
    });
    expect(JSON.stringify(linked.body)).not.toContain("clientToken");
    const localRead = await client
      .post("/api/admin/dispositivos/leitura-local")
      .send({ agentIds: [vendasOwnedId] })
      .expect(200);
    const lease = z
      .strictObject({
        agentIds: z.tuple([z.literal(vendasOwnedId)]),
        issuedAt: z.iso.datetime(),
        expiresAt: z.iso.datetime(),
      })
      .parse(localRead.body);
    expect(Date.parse(lease.expiresAt)).toBeLessThanOrEqual(
      Date.parse(z.object({ expiresAt: z.iso.datetime() }).parse(currentClient.body).expiresAt),
    );
    const attemptId = randomUUID();
    const verified = await client
      .post(GESTAO_FONTE_PATHS.verificar(personaId))
      .send({
        attemptId,
        accountRef: filialSul.clientId,
        expectedClientId: filialSul.clientId,
        agentId: vendasOwnedId,
        name: "Vendas Sul",
        purpose: "Consulta",
        environment: "test",
        dialect: "mssql",
        email: filialSul.email,
        password,
        clientToken,
        sessionKind: "responsible",
        accountLabel: "Filial Sul",
        agentName: "Vendas",
      })
      .expect(200);
    const { preview } = z
      .object({
        status: z.literal("preview"),
        preview: z.object({ previewRef: z.string(), revision: z.string() }),
      })
      .parse(verified.body);
    const path = GESTAO_FONTE_PATHS.confirmar(personaId);
    const confirmation = {
      attemptId,
      previewRef: preview.previewRef,
      expectedRevision: preview.revision,
      confirmed: true,
    };
    const saved = await client.post(path).send(confirmation).expect(200);
    const { sourceId } = z
      .object({ status: z.literal("saved"), sourceId: z.uuid() })
      .parse(saved.body);
    expect(proofs).toBe(2);

    await runtime.close();
    runtime = undefined;
    runtime = await start(true, true);
    await delegated(runtime.app).expect(200);
    const agents = await rpc(runtime.app, bearer, "tools/call", "listar_meus_agentes").expect(200);
    expect(agents.body).toMatchObject({
      result: { structuredContent: { items: [{ agentId: vendasOwnedId }] } },
    });
    const relogin = await login(runtime, "gestao", agentOwner.email, password);
    const tokens = await relogin.get(endpoint).expect(200);
    expect(tokens.body).toMatchObject({
      tokens: [
        {
          tokenId,
          authorizationVersion: 1,
          name: issue.name,
          actions: issue.actions,
          agentIds: issue.agentIds,
        },
      ],
    });
    for (const response of [requests, agents, tools, tokens]) {
      expect(response.text).not.toContain("mgv1_");
      expect(response.text).not.toContain(bearer);
    }
    const reducePath = endpoint + "/" + tokenId + "/reduzir";
    const reduction = {
      expectedVersion: 1,
      actions: ["listar_meus_agentes"],
      agentIds: issue.agentIds,
    };
    await relogin
      .post(reducePath)
      .send({ ...reduction, actions: [] })
      .expect(400);
    const outcomes = await Promise.all([
      relogin.post(reducePath).send(reduction),
      relogin.post(reducePath).send(reduction),
    ]);
    expect(outcomes.map((r) => r.status).sort()).toEqual([204, 409]);
    await delegated(runtime.app).expect(401);
    const reduced = await relogin.get(endpoint).expect(200);
    expect(reduced.body).toMatchObject({
      tokens: [
        {
          tokenId,
          authorizationVersion: 2,
          actions: reduction.actions,
          agentIds: issue.agentIds,
          expiresAt: issue.expiresAt,
        },
      ],
    });
    await rpc(runtime.app, bearer, "tools/call", "listar_solicitacoes_recebidas").expect(401);
    await rpc(runtime.app, bearer, "tools/call", "listar_meus_agentes").expect(200);
    const rotatePath = endpoint + "/" + tokenId + "/rotacionar";
    const rotation = { expectedVersion: 2, confirmed: true, email: agentOwner.email, password };
    await relogin
      .post(rotatePath)
      .send({ ...rotation, confirmed: false })
      .expect(400);
    const rotated = await relogin.post(rotatePath).send(rotation).expect(200);
    expect(rotated.headers["cache-control"]).toContain("no-store");
    const replacement = z
      .strictObject({ tokenId: z.literal(tokenId), bearer: z.string().length(43) })
      .parse(rotated.body);
    expect(replacement.bearer).not.toBe(bearer);
    await rpc(runtime.app, bearer, "tools/list").expect(401);
    await rpc(
      runtime.app,
      replacement.bearer,
      "tools/call",
      "listar_solicitacoes_recebidas",
    ).expect(401);
    await rpc(runtime.app, replacement.bearer, "tools/call", "listar_meus_agentes").expect(200);
    const afterRotation = await relogin.get(endpoint).expect(200);
    expect(afterRotation.body).toMatchObject({
      tokens: [
        {
          tokenId,
          authorizationVersion: 3,
          actions: reduction.actions,
          expiresAt: issue.expiresAt,
        },
      ],
    });
    expect(afterRotation.text).not.toContain(replacement.bearer);
    await relogin
      .post(endpoint + "/" + tokenId + "/revogar")
      .send({})
      .expect(204);
    await rpc(runtime.app, replacement.bearer, "tools/list").expect(401);
    await rpc(runtime.app, bearer, "tools/list").expect(401);
    const hubGrants = new HubManagementGrants(hub.origin, origin.Origin);
    const prior = await hubGrants.list(agentOwner.accessToken, "owner");
    const restricted = await relogin
      .post(endpoint)
      .send({ ...issue, attemptId: randomUUID(), actions: ["listar_meus_agentes"] })
      .expect(201);
    const second = z.object({ bearer: z.string() }).parse(restricted.body);
    const allowed = await rpc(runtime.app, second.bearer, "tools/list").expect(200);
    expect(allowed.body).toMatchObject({ result: { tools: [{ name: "listar_meus_agentes" }] } });
    await rpc(runtime.app, second.bearer, "tools/call", "listar_solicitacoes_recebidas").expect(
      401,
    );
    const active = (await hubGrants.list(agentOwner.accessToken, "owner")).find(
      (row) => !prior.some((existing) => existing.grantId === row.grantId),
    );
    if (!active) throw new Error("Concessão remota ausente.");
    await hubGrants.revoke(agentOwner.accessToken, "owner", active.grantId);
    await rpc(runtime.app, second.bearer, "tools/list").expect(401);
    const resumed = await login(runtime, "admin", filialSul.email, password);
    const receipt = await resumed
      .get(GESTAO_FONTE_PATHS.tentativa(personaId, attemptId))
      .expect(200);
    const replay = await resumed.post(path).send(confirmation).expect(200);
    for (const response of [receipt, replay])
      expect(response.body).toMatchObject({ attemptId, status: "saved", sourceId });
    const list = await resumed.get(path).expect(200);
    expect(list.body).toMatchObject({ fontes: [{ id: sourceId, name: "Vendas Sul" }] });
    expect(proofs).toBe(2);
    for (const response of [verified, saved, receipt, replay, list]) {
      expect(response.text).not.toContain(clientToken);
      expect(response.text).not.toContain(password);
    }

    // A separate persona registers the same physical fixture through the approved request.
    const pilot = z
      .object({ persona: z.object({ id: z.uuid() }) })
      .parse(
        (
          await resumed
            .post("/api/admin/personas")
            .send({ name: "Piloto", specialty: "Pedidos", instructions: "" })
            .expect(201)
        ).body,
      ).persona;
    const basePath = "/api/admin/personas/" + pilot.id;
    await resumed
      .post(basePath + "/delegation/create")
      .send({ expectedVersion: 0, administrative: ["gerenciar_fontes"] })
      .expect(200);
    const setupToken = z.object({ tokenId: z.uuid(), bearer: z.string() }).parse(
      (
        await resumed
          .post(basePath + "/tokens")
          .send({
            name: "Cadastro",
            permissions: { ...permissions, administrative: ["gerenciar_fontes"] },
            delegation: permissions,
            expiresAt: null,
          })
          .expect(201)
      ).body,
    );
    const linkId = randomUUID();
    await resumed
      .post(basePath + "/contas")
      .send({ attemptId: linkId, accountRef: filialSul.clientId })
      .expect(201);
    const actionPath = basePath + "/contas/acoes";
    const published = z
      .object({
        actions: z.tuple([z.object({ key: z.string(), agentId: z.literal(vendasOwnedId) })]),
      })
      .parse(
        (
          await resumed
            .post(actionPath)
            .send({ step: "list", accountRef: filialSul.clientId })
            .expect(200)
        ).body,
      ).actions[0];
    const setupGrant = {
      ...primary,
      actions: ["consultar", "preparar_acao"],
      actionKeys: [published.key],
      attemptId: randomUUID(),
      tokenId: setupToken.tokenId,
      accountLinkId: linkId,
      agentIds: [vendasOwnedId],
    };
    await resumed
      .post(basePath + "/contas/permissoes")
      .send(setupGrant)
      .expect(201);
    const pilotCall = (name: string, args: object) =>
      invokeSetup(runtime!.app, name, args, setupToken.bearer);
    const actionTarget = { accountRef: linkId, agentId: vendasOwnedId };
    expect(await pilotCall("listar_acoes_autorizadas", actionTarget)).toMatchObject({
      items: [published],
    });
    const requested = { ...actionTarget, key: published.key, attemptId: randomUUID() };
    const actionReview = z
      .object({ id: z.uuid(), state: z.literal("aguardando_client") })
      .parse(await pilotCall("solicitar_revisao_acao", requested));
    expect(await pilotCall("consultar_solicitacao_acao", requested)).toMatchObject(actionReview);
    const check = await resumed
      .post(actionPath)
      .send({ step: "review", accountRef: filialSul.clientId, review: actionReview.id })
      .expect(200);
    expect(check.body).toMatchObject({
      key: published.key,
      tokenId: setupToken.tokenId,
      oauth: false,
    });
    expect(check.text).not.toMatch(/mgv1_|proof|hubAccessToken/);
    const target = { requestId: pending.requestId, accountRef: linkId, agentId: vendasOwnedId };
    const startSetup = "iniciar_cadastro_fonte";
    expect(await pilotCall(startSetup, { ...target, requestId: randomUUID() })).not.toHaveProperty(
      "url",
    );
    const response = await pilotCall(startSetup, target);
    expect(response).toHaveProperty("url");
    const setup = z.object({ url: z.url(), resultRef: z.uuid() }).parse(response);
    const setupUrl = new URL(setup.url);
    const page = await resumed.get(setupUrl.pathname).expect(200);
    expect(page.text).toContain(vendasOwnedId);
    expect(page.text).toContain(pending.requestId);
    const save = {
      csrf: setupUrl.hash.slice(1),
      ownerEmail: filialSul.email,
      ownerPassword: password,
      name: "Vendas piloto",
      purpose: "Pedidos",
      environment: "test",
      agentId: vendasOwnedId,
      dialect: "mssql",
      email: filialSul.email,
      password,
      clientToken,
    };
    await resumed
      .post(setupUrl.pathname)
      .type("form")
      .send({ ...save, agentId: tetoAgentId })
      .expect(400);
    await resumed.post(setupUrl.pathname).type("form").send(save).expect(200);
    await resumed.post(setupUrl.pathname).type("form").send(save).expect(400);
    const result = await pilotCall("consultar_resultado_cadastro_fonte", {
      resultRef: setup.resultRef,
    });
    expect(result).toMatchObject({ status: "committed" });
    expect(JSON.stringify(result)).not.toContain(clientToken);
    expect(JSON.stringify(await pilotCall("listar_fontes", {}))).not.toContain("Vendas piloto");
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
}

async function invokeSetup(pilotApp: Runtime["app"], name: string, args: object, bearer: string) {
  return toolJson(
    parseMcpPayload(
      await request(pilotApp)
        .post("/mcp")
        .set(origin)
        .set("Authorization", "Bearer " + bearer)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        })
        .expect(200),
    ),
  );
}
