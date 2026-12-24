import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GESTAO_PEDIDOS_PATHS } from "../../src/application/persona-v2/gestao-pedidos-rotas.js";
import {
  GESTAO_MCP_PATH,
  GESTAO_OAUTH_ISSUER_PATH,
  GESTAO_OAUTH_MCP_PATH,
  GESTAO_OAUTH_SCOPE,
} from "../../src/application/persona-v2/gestao-catalog.js";
import { GESTAO_OWNER_HIDDEN_TOOLS } from "../../src/application/persona-v2/gestao-owner-catalog.js";
import {
  gestaoOwnerHumanConfirmHtmlPath,
  gestaoOwnerHumanConfirmPath,
} from "../../src/infrastructure/mcp/gestao-owner-tools-http.js";
import { parseMcpPayload, toolJson } from "../helpers/mcp-rpc.js";
import {
  createGestaoI02Fixture,
  loadGestaoI02HubFixture,
  GESTAO_I01_PERSONA_ID,
  type GestaoI02HubFixture,
} from "../helpers/gestao-i02/app.js";
import {
  GESTAO_I02_HOST_HEADERS,
  GESTAO_I02_MCP_ORIGIN,
  GESTAO_I02_OAUTH_CLIENT_ID,
  GESTAO_I02_OAUTH_REDIRECT,
  GESTAO_I02_PORTS,
} from "../helpers/gestao-i02/resources.js";
import { spawnGestaoI02Hub, type GestaoI02HubProcess } from "../helpers/gestao-i02/spawn-hub.js";

const origin = GESTAO_I02_HOST_HEADERS;
const mcpAccept = "application/json, text/event-stream";

const rpc = (method: string, params?: Record<string, unknown>) => ({
  jsonrpc: "2.0" as const,
  id: 1,
  method,
  ...(params ? { params } : {}),
});

const hiddenValue = (html: string, name: string): string => {
  const match = new RegExp(`name="${name}" value="([^"]*)"`, "u").exec(html);
  return match?.[1] ?? "";
};

const inboxItems = (
  body: unknown,
): readonly {
  requestId: string;
  revision: number;
  publicRoundRef: string;
  agentId: string;
  accountRef?: string;
}[] => {
  if (typeof body !== "object" || body === null || !("items" in body)) {
    return [];
  }
  const items = (body as { items?: unknown }).items;
  return Array.isArray(items)
    ? (items as {
        requestId: string;
        revision: number;
        publicRoundRef: string;
        agentId: string;
        accountRef?: string;
      }[])
    : [];
};

const ownerTokenBody = (name: string, actions: readonly string[], agentIds: readonly string[]) => ({
  name,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  actions,
  agentIds,
});

describe("I02 dois processos Hub+MCP (ida console→IA, volta IA→console)", () => {
  let hub: GestaoI02HubProcess;
  let fixture: GestaoI02HubFixture;
  let runtime: ReturnType<typeof createGestaoI02Fixture>["runtime"];
  let server: Server;

  beforeAll(async () => {
    hub = await spawnGestaoI02Hub();
    fixture = await loadGestaoI02HubFixture(hub.origin);
    const composed = createGestaoI02Fixture({ hubOrigin: hub.origin, fixture });
    runtime = composed.runtime;
    server = createServer(runtime.app);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(GESTAO_I02_PORTS.mcp, "127.0.0.1", () => resolve());
    });
  }, 40_000);

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      if (!server) {
        resolve();
        return;
      }
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await hub?.close();
  }, 15_000);

  it("health MCP 5288 e hub 5388; origens só 5288; sem /management", async () => {
    await request(runtime.app)
      .get("/api/gestao/disponibilidade")
      .set(origin)
      .expect(200, { available: true, ownerTokens: true });
    const health = await fetch("http://127.0.0.1:5288/api/i01/health", {
      headers: { Origin: "http://127.0.0.1:5288" },
    });
    expect(health.status).toBe(200);
    const body = (await health.json()) as {
      isolated: boolean;
      managementRoutesMounted: boolean;
      origin: string;
    };
    expect(body.isolated).toBe(true);
    expect(body.managementRoutesMounted).toBe(false);
    expect(body.origin).toBe("http://127.0.0.1:5288");
    const hubHealth = await fetch(`${hub.origin}/__i02/health`);
    expect(hubHealth.status).toBe(200);
    const hubBody = (await hubHealth.json()) as {
      managementRoutesMounted: boolean;
      persistence: string;
      port: number;
    };
    expect(hubBody.managementRoutesMounted).toBe(false);
    expect(hubBody.persistence).toBe("memory");
    expect(hubBody.port).toBe(5388);
    expect([...runtime.persona.origins]).toEqual(["http://127.0.0.1:5288"]);
  });

  it("V05 ida: titular M03 pede no console; dono T02 lista/prepara; HTML /confirmacao (não /decisao)", async () => {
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
    expect(asked.body.status).toBe("confirmed");
    const gestao = await owner
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    expect(gestao.status).toBe(200);
    const issued = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send({
        name: "Operador I02",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
        agentIds: [fixture.vendasOwnedId],
      });
    expect(issued.status).toBe(201);
    const listed = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer as string}`)
      .send(rpc("tools/call", { name: "listar_solicitacoes_recebidas", arguments: {} }));
    expect(listed.status).toBe(200);
    const item = (
      listed.body.result.structuredContent.items as {
        requestId: string;
        revision: number;
        publicRef: string;
        agentId: string;
      }[]
    ).find((row) => row.agentId === fixture.vendasOwnedId);
    expect(item?.requestId).toEqual(expect.any(String));
    if (item === undefined) {
      throw new Error("caixa T02 sem o pedido da Filial Sul (hub)");
    }
    // V05: the updated hub must reject stale approvals and refusals before
    // the current owner confirms the same pending request below.
    for (const action of ["approve", "reject"]) {
      const stale = await fetch(
        new URL(`/api/v1/me/client-access-requests/${item.requestId}/${action}`, hub.origin),
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${fixture.agentOwner.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            attemptId: randomUUID(),
            expectedRevision: item.revision + 1,
            publicRef: item.publicRef,
          }),
        },
      );
      expect(stale.status).toBe(409);
    }
    const sneak = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer as string}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: {
            requestId: item.requestId,
            expectedRevision: item.revision,
            action: "approve",
          },
        }),
      );
    expect(sneak.body.result.isError).toBe(true);
    const prepared = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer as string}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: item.requestId, expectedRevision: item.revision },
        }),
      );
    expect(prepared.body.result.isError).toBe(false);
    expect(prepared.body.result.structuredContent.nextAction).toBe("confirmar_no_navegador");
    const wrongPost = GESTAO_PEDIDOS_PATHS.decisao(item.requestId);
    expect(wrongPost).toContain("/decisao");
    expect(wrongPost).not.toContain("/confirmacao");
    const jsonPath = gestaoOwnerHumanConfirmPath(item.requestId);
    const htmlPath = gestaoOwnerHumanConfirmHtmlPath(item.requestId);
    expect(jsonPath).toContain("/confirmacao");
    expect(htmlPath).toBe(`/confirmacao/${item.requestId}`);
    expect(prepared.body.result.structuredContent.reviewUrl).toContain(htmlPath);
    const page = await owner.get(htmlPath).set(origin);
    expect(page.status).toBe(200);
    expect(page.text).toContain("Aprovar");
    expect(page.text).toContain("Recusar");
    expect(page.text).not.toContain("/decisao");
    const decided = await owner
      .post(htmlPath)
      .set(origin)
      .type("form")
      .send({
        attemptId: hiddenValue(page.text, "attemptId"),
        expectedRevision: hiddenValue(page.text, "expectedRevision"),
        publicRef: hiddenValue(page.text, "publicRef"),
        csrf: hiddenValue(page.text, "csrf"),
        action: "approve",
      });
    expect(decided.status).toBe(200);
    expect(decided.text).toContain('data-estado="approved"');
    // A lost response must not allow the same attempt to approve twice or switch action.
    for (const action of ["approve", "reject"]) {
      const repeated = await fetch(
        new URL(`/api/v1/me/client-access-requests/${item.requestId}/${action}`, hub.origin),
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${fixture.agentOwner.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            attemptId: hiddenValue(page.text, "attemptId"),
            expectedRevision: item.revision,
            publicRef: item.publicRef,
          }),
        },
      );
      expect(repeated.status).toBe(409);
    }
    expect(jsonPath).toContain("/api/gestao/pedidos/");
    expect(jsonPath).not.toBe(htmlPath);
  });

  it("H010/H018 e saúde usam o perfil do proprietário sem expor credenciais", async () => {
    const owner = request.agent(runtime.app);
    const login = await owner
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    expect(login.body.capabilities).toEqual(["F01", "F02", "F03", "F04", "F10"]);
    const read = (path: string) =>
      owner
        .get("/api/gestao/" + path)
        .set(origin)
        .set("x-csrf-token", login.body.csrfToken as string);
    const first = await read("catalogo?scope=personal&page=1&pageSize=1");
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      scope: "personal",
      page: 1,
      pageSize: 1,
      total: 2,
      count: 1,
    });
    const filtered = await read("catalogo?search=teto&pageSize=1");
    expect(filtered.body).toEqual({
      scope: "personal",
      page: 1,
      pageSize: 1,
      count: 1,
      total: 1,
      items: [
        {
          agentId: fixture.tetoAgentId,
          name: expect.stringMatching(/teto/i),
          status: "active",
          connectionObservedOnThisInstance: false,
        },
      ],
    });
    const other = request.agent(runtime.app);
    const otherLogin = await other
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.cadastroManager.email, password: fixture.password });
    const isolated = await other
      .get("/api/gestao/catalogo?pageSize=1")
      .set(origin)
      .set("x-csrf-token", otherLogin.body.csrfToken as string);
    expect(isolated.body).toMatchObject({ items: [], total: 0, count: 0 });
    await owner.get("/api/gestao/catalogo").set(origin).expect(403);
    expect((await read("catalogo?scope=global")).status).toBeGreaterThanOrEqual(400);
    const clients = await read("clientes");
    expect(clients.status).toBe(200);
    const links = await read("agentes/" + fixture.vendasOwnedId + "/clientes");
    expect(links.status).toBe(200);
    expect(links.body.clients).toContainEqual({
      clientId: fixture.filialSul.clientId,
      approved: true,
    });
    expect(JSON.stringify([clients.body, links.body])).not.toMatch(/email|mobile|token|password/i);
    for (const probe of ["ping", "live", "ready", "redis", "saude"]) {
      const result = await read("diagnostico/" + probe);
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ available: expect.any(Boolean) });
    }
    await owner.get("/api/gestao/clientes").set(origin).expect(403);
    await owner
      .post("/api/gestao/logout")
      .set(origin)
      .set("x-csrf-token", login.body.csrfToken as string);
    expect((await read("clientes")).status).toBeGreaterThanOrEqual(400);
  });

  it("ida Recusar: HTML /confirmacao (confirmHumanDecision, 15 min) afirma rejected; sem /decisao", async () => {
    const client = request.agent(runtime.app);
    const owner = request.agent(runtime.app);
    const matriz = await client
      .post("/api/admin/login")
      .set(origin)
      .send({ email: fixture.matriz.email, password: fixture.password });
    expect(matriz.status).toBe(200);
    const asked = await client
      .post(GESTAO_PEDIDOS_PATHS.pedidos(fixture.matriz.clientId))
      .set(origin)
      .set("x-csrf-token", matriz.body.csrfToken as string)
      .send({
        attemptId: randomUUID(),
        agentId: fixture.tetoAgentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(asked.status).toBe(200);
    const listed = await client
      .get(GESTAO_PEDIDOS_PATHS.pedidos(fixture.matriz.clientId))
      .set(origin)
      .set("x-csrf-token", matriz.body.csrfToken as string);
    const matrizItem = inboxItems(listed.body).find(
      (row) => row.agentId === fixture.tetoAgentId && row.accountRef === fixture.matriz.clientId,
    );
    expect(matrizItem?.requestId).toEqual(expect.any(String));
    if (matrizItem === undefined) {
      throw new Error("SuperTest Recusar: Matriz sem o pedido fresco do agente teto");
    }
    expect(matrizItem.accountRef).not.toBe(fixture.filialSul.clientId);
    const gestao = await owner
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    expect(gestao.status).toBe(200);
    const issued = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send(
        ownerTokenBody(
          "Operador Recusar I02",
          ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
          [fixture.tetoAgentId],
        ),
      );
    expect(issued.status).toBe(201);
    const prepared = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer as string}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: matrizItem.requestId, expectedRevision: matrizItem.revision },
        }),
      );
    expect(prepared.body.result.isError).toBe(false);
    const htmlPath = gestaoOwnerHumanConfirmHtmlPath(matrizItem.requestId);
    expect(htmlPath).toBe(`/confirmacao/${matrizItem.requestId}`);
    expect(htmlPath).not.toContain("/decisao");
    const page = await owner.get(htmlPath).set(origin);
    expect(page.status).toBe(200);
    expect(page.text).toContain("Recusar");
    expect(page.text).not.toContain("/decisao");
    const decided = await owner
      .post(htmlPath)
      .set(origin)
      .type("form")
      .send({
        attemptId: hiddenValue(page.text, "attemptId"),
        expectedRevision: hiddenValue(page.text, "expectedRevision"),
        publicRef: hiddenValue(page.text, "publicRef"),
        csrf: hiddenValue(page.text, "csrf"),
        action: "reject",
      });
    expect(decided.status).toBe(200);
    expect(decided.text).toContain('data-estado="rejected"');
    expect(decided.text).toContain(`data-request-id="${matrizItem.requestId}"`);
    expect(decided.text).not.toContain('data-estado="approved"');
    expect(decided.text).toContain("Não passou por /decisao");
  });

  it("volta: T01 pede no /mcp da persona; dono decide em M03 /decisao (não /confirmacao)", async () => {
    const client = request.agent(runtime.app);
    const owner = request.agent(runtime.app);
    const matriz = await client
      .post("/api/admin/login")
      .set(origin)
      .send({ email: fixture.matriz.email, password: fixture.password });
    expect(matriz.status).toBe(200);
    const granted = await runtime.persona.issueClientGrant({
      clientId: fixture.matriz.clientId,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [fixture.vendasOwnedId],
    });
    const sent = parseMcpPayload(
      await client
        .post("/mcp")
        .set(origin)
        .set("Authorization", `Bearer ${granted.bearer}`)
        .set("Accept", mcpAccept)
        .set("Content-Type", "application/json")
        .send(
          rpc("tools/call", {
            name: "solicitar_acesso_agente",
            arguments: {
              accountRef: granted.accountRef,
              agentId: fixture.vendasOwnedId,
            },
          }),
        ),
    );
    expect((sent.result as { isError?: boolean } | undefined)?.isError).not.toBe(true);
    expect(toolJson(sent).requested ?? toolJson(sent).newRequests).toEqual(
      expect.arrayContaining([fixture.vendasOwnedId]),
    );
    const gestao = await owner
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    const inbox = await owner
      .get(GESTAO_PEDIDOS_PATHS.inbox)
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string);
    const pending = inboxItems(inbox.body).find((item) => item.agentId === fixture.vendasOwnedId);
    expect(pending?.requestId).toEqual(expect.any(String));
    if (pending === undefined) {
      throw new Error("caixa M03 sem o pedido da Matriz (hub)");
    }
    const getDoesNotDecide = await owner
      .get(GESTAO_PEDIDOS_PATHS.decisao(pending.requestId))
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string);
    expect(getDoesNotDecide.status).toBeGreaterThanOrEqual(400);
    const decided = await owner
      .post(GESTAO_PEDIDOS_PATHS.decisao(pending.requestId))
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send({
        attemptId: randomUUID(),
        expectedRevision: pending.revision,
        decision: "approve",
        publicRoundRef: pending.publicRoundRef,
      });
    expect(decided.status).toBe(200);
    expect(decided.body.status).toBe("confirmed");
    const approved = parseMcpPayload(
      await client
        .post("/mcp")
        .set(origin)
        .set("Authorization", `Bearer ${granted.bearer}`)
        .set("Accept", mcpAccept)
        .set("Content-Type", "application/json")
        .send(
          rpc("tools/call", {
            name: "iniciar_cadastro_fonte",
            arguments: {
              requestId: pending.requestId,
              accountRef: granted.accountRef,
              agentId: fixture.vendasOwnedId,
            },
          }),
        ),
    );
    expect((approved.result as { isError?: boolean } | undefined)?.isError).not.toBe(true);
    expect(String(toolJson(approved).url ?? "")).toContain("/app/setup/");
  });

  it("V08/V09 recorte: Bearer T01 não usa /mcp/gestao; tool oculta recusada; T02 Bearer não decide", async () => {
    const agent = request.agent(runtime.app);
    const granted = await runtime.persona.issueClientGrant({
      clientId: fixture.filialSul.clientId,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [fixture.vendasOwnedId],
    });
    const crossed = await agent
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${granted.bearer}`)
      .send(rpc("tools/list"));
    expect(crossed.status).toBeGreaterThanOrEqual(400);
    const gestao = await agent
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    const issued = await agent
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send({
        name: "Cruzado",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas"],
        agentIds: [fixture.vendasOwnedId],
      });
    const hidden = GESTAO_OWNER_HIDDEN_TOOLS[0];
    expect(hidden).toBeTruthy();
    const sneak = await agent
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer as string}`)
      .send(rpc("tools/call", { name: hidden, arguments: {} }));
    expect(sneak.body.result?.isError ?? sneak.status >= 400).toBe(true);
    const personaWithOwner = parseMcpPayload(
      await agent
        .post("/mcp")
        .set(origin)
        .set("Authorization", `Bearer ${issued.body.bearer as string}`)
        .set("Accept", mcpAccept)
        .set("Content-Type", "application/json")
        .send(rpc("tools/list")),
    );
    expect(
      personaWithOwner.error ?? (personaWithOwner.result as { isError?: boolean })?.isError,
    ).toBeTruthy();
  });

  it("V07 negativos: concessão insuficiente, tool oculta, outro User, teto de agentes", async () => {
    const client = request.agent(runtime.app);
    const owner = request.agent(runtime.app);
    const other = request.agent(runtime.app);
    const emptyGrant = await runtime.persona.issueClientGrant({
      clientId: fixture.filialSul.clientId,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [fixture.vendasOwnedId],
      selectedGrantIds: [],
    });
    const hiddenList = parseMcpPayload(
      await client
        .post("/mcp")
        .set(origin)
        .set("Authorization", `Bearer ${emptyGrant.bearer}`)
        .set("Accept", mcpAccept)
        .set("Content-Type", "application/json")
        .send(rpc("tools/list")),
    );
    const hiddenNames = (
      (hiddenList.result as { tools?: { name: string }[] } | undefined)?.tools ?? []
    ).map((tool) => tool.name);
    expect(hiddenNames).not.toContain("solicitar_acesso_agente");
    const hiddenCall = parseMcpPayload(
      await client
        .post("/mcp")
        .set(origin)
        .set("Authorization", `Bearer ${emptyGrant.bearer}`)
        .set("Accept", mcpAccept)
        .set("Content-Type", "application/json")
        .send(
          rpc("tools/call", {
            name: "solicitar_acesso_agente",
            arguments: {
              accountRef: emptyGrant.accountRef,
              agentId: fixture.vendasOwnedId,
            },
          }),
        ),
    );
    expect(
      hiddenCall.error ?? (hiddenCall.result as { isError?: boolean } | undefined)?.isError,
    ).toBeTruthy();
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
        agentId: fixture.tetoAgentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(asked.status).toBe(200);
    const listedSul = await client
      .get(GESTAO_PEDIDOS_PATHS.pedidos(fixture.filialSul.clientId))
      .set(origin)
      .set("x-csrf-token", sul.body.csrfToken as string);
    const sulItem = inboxItems(listedSul.body).find(
      (row) => row.agentId === fixture.tetoAgentId && row.accountRef === fixture.filialSul.clientId,
    );
    expect(sulItem?.requestId).toEqual(expect.any(String));
    if (sulItem === undefined) {
      throw new Error("V07: Filial Sul sem o pedido fresco do agente teto");
    }
    expect(sulItem.accountRef).not.toBe(fixture.matriz.clientId);
    const gestao = await owner
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    expect(gestao.status).toBe(200);
    const csrf = gestao.body.csrfToken as string;
    const listOnly = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", csrf)
      .send(
        ownerTokenBody("V07 só listar", ["listar_solicitacoes_recebidas"], [fixture.tetoAgentId]),
      );
    expect(listOnly.status).toBe(201);
    const listedTools = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${listOnly.body.bearer as string}`)
      .send(rpc("tools/list"));
    const listOnlyNames = (listedTools.body.result.tools as { name: string }[]).map(
      (tool) => tool.name,
    );
    expect(listOnlyNames).toContain("listar_solicitacoes_recebidas");
    expect(listOnlyNames).not.toContain("preparar_decisao_de_acesso");
    const sneakPrepare = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${listOnly.body.bearer as string}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: sulItem.requestId, expectedRevision: sulItem.revision },
        }),
      );
    expect(sneakPrepare.body.result.isError).toBe(true);
    const hidden = GESTAO_OWNER_HIDDEN_TOOLS[0];
    expect(hidden).toBeTruthy();
    const hiddenTool = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${listOnly.body.bearer as string}`)
      .send(rpc("tools/call", { name: hidden, arguments: { requestId: sulItem.requestId } }));
    expect(hiddenTool.body.result?.isError ?? hiddenTool.status >= 400).toBe(true);
    const zeroAgents = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", csrf)
      .send(
        ownerTokenBody(
          "V07 teto vazio",
          ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
          [],
        ),
      );
    const zeroListed = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${zeroAgents.body.bearer as string}`)
      .send(rpc("tools/call", { name: "listar_solicitacoes_recebidas", arguments: {} }));
    expect(zeroListed.body.result.isError).toBe(false);
    expect(zeroListed.body.result.structuredContent.total).toBe(0);
    expect(zeroListed.body.result.structuredContent.items).toEqual([]);
    const vendasCeiling = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", csrf)
      .send(
        ownerTokenBody(
          "V07 teto Vendas",
          ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
          [fixture.vendasOwnedId],
        ),
      );
    const vendasListed = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${vendasCeiling.body.bearer as string}`)
      .send(rpc("tools/call", { name: "listar_solicitacoes_recebidas", arguments: {} }));
    expect(
      (vendasListed.body.result.structuredContent.items as { requestId: string }[]).some(
        (row) => row.requestId === sulItem.requestId,
      ),
    ).toBe(false);
    const vendasPrepare = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${vendasCeiling.body.bearer as string}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: sulItem.requestId, expectedRevision: sulItem.revision },
        }),
      );
    expect(vendasPrepare.body.result.isError).toBe(true);
    const tetoCeiling = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", csrf)
      .send(
        ownerTokenBody(
          "V07 teto certo",
          ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
          [fixture.tetoAgentId],
        ),
      );
    const prepared = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${tetoCeiling.body.bearer as string}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: sulItem.requestId, expectedRevision: sulItem.revision },
        }),
      );
    expect(prepared.body.result.isError).toBe(false);
    const htmlPath = gestaoOwnerHumanConfirmHtmlPath(sulItem.requestId);
    const otherLogin = await other
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.cadastroManager.email, password: fixture.password });
    expect(otherLogin.status).toBe(200);
    const stolenGet = await other.get(htmlPath).set(origin);
    expect(stolenGet.status).toBe(403);
    expect(stolenGet.text).not.toContain('data-estado="approved"');
    expect(stolenGet.text).not.toContain('data-estado="rejected"');
    const stolenPost = await other
      .post(htmlPath)
      .set(origin)
      .type("form")
      .send({
        attemptId: randomUUID(),
        expectedRevision: String(sulItem.revision),
        csrf: randomUUID(),
        action: "reject",
      });
    expect(stolenPost.status).toBeGreaterThanOrEqual(400);
    expect(stolenPost.status).not.toBe(200);
    const ownerPage = await owner.get(htmlPath).set(origin);
    expect(ownerPage.status).toBe(200);
    expect(ownerPage.text).toContain("Recusar");
  });

  it("V08 PKCE/OAuth gestão ponta a ponta: se7e:gestao, refresh one-time, sem JWT", async () => {
    const agent = request.agent(runtime.app);
    const gestao = await agent
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    expect(gestao.status).toBe(200);
    const issued = await agent
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send({
        name: "OAuth I02",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas"],
        agentIds: [fixture.vendasOwnedId],
      });
    expect(issued.status).toBe(201);
    const verifier = "a".repeat(43);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const resource = `${GESTAO_I02_MCP_ORIGIN}${GESTAO_OAUTH_MCP_PATH}`;
    const authorize = await agent.get(`${GESTAO_OAUTH_ISSUER_PATH}/authorize`).set(origin).query({
      client_id: GESTAO_I02_OAUTH_CLIENT_ID,
      redirect_uri: GESTAO_I02_OAUTH_REDIRECT,
      resource,
      scope: GESTAO_OAUTH_SCOPE,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: challenge,
      state: "i02-pkce",
    });
    expect(authorize.status).toBe(200);
    expect(authorize.text).toContain("Token de gestão");
    const authenticated = await agent
      .post(`${GESTAO_OAUTH_ISSUER_PATH}/authenticate`)
      .set(origin)
      .type("form")
      .send({
        transaction: hiddenValue(authorize.text, "transaction"),
        csrf: hiddenValue(authorize.text, "csrf"),
        token: issued.body.bearer as string,
      });
    expect(authenticated.status).toBe(200);
    expect(authenticated.text).toContain("Revise o acesso de gestão");
    const consented = await agent
      .post(`${GESTAO_OAUTH_ISSUER_PATH}/consent`)
      .set(origin)
      .type("form")
      .redirects(0)
      .send({
        transaction: hiddenValue(authenticated.text, "transaction"),
        csrf: hiddenValue(authenticated.text, "csrf"),
        confirmed: "yes",
        actions: "listar_solicitacoes_recebidas",
        agentIds: fixture.vendasOwnedId,
      });
    expect(consented.status).toBe(303);
    const redirect = new URL(consented.headers.location!);
    expect(redirect.origin + redirect.pathname).toBe(GESTAO_I02_OAUTH_REDIRECT);
    const code = redirect.searchParams.get("code");
    expect(code).toEqual(expect.any(String));
    const tokens = await agent
      .post(`${GESTAO_OAUTH_ISSUER_PATH}/token`)
      .set(origin)
      .type("form")
      .send({
        grant_type: "authorization_code",
        code,
        client_id: GESTAO_I02_OAUTH_CLIENT_ID,
        redirect_uri: GESTAO_I02_OAUTH_REDIRECT,
        resource,
        code_verifier: verifier,
      });
    expect(tokens.status).toBe(200);
    expect(tokens.body.scope).toBe(GESTAO_OAUTH_SCOPE);
    expect(tokens.body.token_type).toBe("Bearer");
    const jwt = await agent
      .post(GESTAO_OAUTH_MCP_PATH)
      .set(origin)
      .set("Authorization", "Bearer eyJhbGciOiJub25lIn0.e30.e30")
      .send(rpc("tools/list"));
    expect(jwt.status).toBeGreaterThanOrEqual(400);
    const listed = await agent
      .post(GESTAO_OAUTH_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${tokens.body.access_token as string}`)
      .send(rpc("tools/list"));
    expect(listed.status).toBe(200);
    const names = (listed.body.result as { tools?: { name: string }[] }).tools?.map(
      (tool) => tool.name,
    );
    expect(names).toEqual(expect.arrayContaining(["listar_solicitacoes_recebidas"]));
    const renewed = await agent
      .post(`${GESTAO_OAUTH_ISSUER_PATH}/token`)
      .set(origin)
      .type("form")
      .send({
        grant_type: "refresh_token",
        refresh_token: tokens.body.refresh_token as string,
        client_id: GESTAO_I02_OAUTH_CLIENT_ID,
        resource,
      });
    expect(renewed.status).toBe(200);
    expect(renewed.body.access_token).toEqual(expect.any(String));
    const replay = await agent
      .post(`${GESTAO_OAUTH_ISSUER_PATH}/token`)
      .set(origin)
      .type("form")
      .send({
        grant_type: "refresh_token",
        refresh_token: tokens.body.refresh_token as string,
        client_id: GESTAO_I02_OAUTH_CLIENT_ID,
        resource,
      });
    expect(replay.status).toBeGreaterThanOrEqual(400);
    expect(replay.body.error).toBe("invalid_grant");
  });

  it("serve o console Vue em /app na 5288 quando web/dist existe", async () => {
    const index = resolve("web/dist/persona-v2.html");
    const spa = await request(runtime.app).get("/app").set(origin);
    expect(spa.status).not.toBe(404);
    if (!existsSync(index)) {
      expect(spa.status).toBe(503);
      expect(spa.text).toContain("npm run web:build");
      return;
    }
    expect(spa.status).toBe(200);
    expect(spa.text).toMatch(/persona-v2|Se7e/u);
    expect(spa.text).not.toContain("/management/");
  });

  it("W03 HTTP: M05 { entries } e T02 v1; [] = zero; sem vínculo = zero", async () => {
    const agent = request.agent(runtime.app);
    const login = await agent
      .post("/api/admin/login")
      .set(origin)
      .send({ email: fixture.matriz.email, password: fixture.password });
    expect(login.status).toBe(200);
    const csrf = login.body.csrfToken as string;
    const originator = {
      kind: "persona_token" as const,
      id: randomUUID(),
      version: 1,
      personaId: GESTAO_I01_PERSONA_ID,
    };
    const missingLink = await agent
      .post(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/grants`)
      .set(origin)
      .set("x-csrf-token", csrf)
      .send({
        originator,
        entries: [
          {
            accountLinkId: randomUUID(),
            accountLinkVersion: 1,
            actions: ["consultar"],
            agentIds: [],
            newAgentIds: "none",
          },
        ],
      });
    expect(missingLink.status).toBe(403);
    const linked = await agent
      .post(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/contas`)
      .set(origin)
      .set("x-csrf-token", csrf)
      .send({ hubClientId: fixture.filialSul.clientId });
    expect(linked.status).toBe(201);
    const accountLinkId = linked.body.id as string;
    const accountLinkVersion = linked.body.version as number;
    const emptyGrants = await agent
      .post(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/grants`)
      .set(origin)
      .set("x-csrf-token", csrf)
      .send({ originator, entries: [] });
    expect(emptyGrants.status).toBe(201);
    expect(emptyGrants.body.entries).toEqual([]);
    const emptyPower = await agent
      .get(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/poder`)
      .query({ tokenId: originator.id, version: "1", oauthConsent: "true" })
      .set(origin)
      .set("x-csrf-token", csrf);
    expect(emptyPower.status).toBe(200);
    expect(emptyPower.body.entries).toEqual([]);
    expect(emptyPower.body.zero).toBe(true);
    const granted = await agent
      .post(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/grants`)
      .set(origin)
      .set("x-csrf-token", csrf)
      .send({
        originator,
        entries: [
          {
            accountLinkId,
            accountLinkVersion,
            actions: ["consultar"],
            agentIds: [fixture.vendasOwnedId],
            newAgentIds: "none",
          },
        ],
      });
    expect(granted.status).toBe(201);
    expect(Array.isArray(granted.body.entries)).toBe(true);
    const emptyConsent = await agent
      .post(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/consentimento`)
      .set(origin)
      .set("x-csrf-token", csrf)
      .send({ originator, entries: [] });
    expect(emptyConsent.status).toBe(200);
    expect(emptyConsent.body.entries).toEqual([]);
    const zeroAfterConsent = await agent
      .get(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/poder`)
      .query({ tokenId: originator.id, version: "1", oauthConsent: "true" })
      .set(origin)
      .set("x-csrf-token", csrf);
    expect(zeroAfterConsent.body.zero).toBe(true);
    const selected = await agent
      .post(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/consentimento`)
      .set(origin)
      .set("x-csrf-token", csrf)
      .send({
        originator,
        entries: [
          {
            accountLinkId,
            accountLinkVersion,
            actions: ["consultar"],
            agentIds: [fixture.vendasOwnedId],
            newAgentIds: "none",
          },
        ],
      });
    expect(selected.status).toBe(200);
    expect(selected.body.entries.length).toBeGreaterThan(0);
    const withPower = await agent
      .get(`/api/admin/personas/${GESTAO_I01_PERSONA_ID}/poder`)
      .query({ tokenId: originator.id, version: "1", oauthConsent: "true" })
      .set(origin)
      .set("x-csrf-token", csrf);
    expect(withPower.body.zero).toBe(false);
    const zeroGrant = await runtime.persona.issueClientGrant({
      clientId: fixture.matriz.clientId,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [fixture.vendasOwnedId],
      selectedGrantIds: [],
    });
    expect(zeroGrant.grantId).toEqual(expect.any(String));
    const owner = request.agent(runtime.app);
    const gestao = await owner
      .post("/api/gestao/login")
      .set(origin)
      .send({ email: fixture.agentOwner.email, password: fixture.password });
    expect(gestao.status).toBe(200);
    const rejectedEntries = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send({
        name: "T02 recusa entries",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        entries: [],
      });
    expect(rejectedEntries.status).toBe(400);
    const emptyT02 = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.body.csrfToken as string)
      .send({
        name: "T02 zero",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: [],
        agentIds: [],
      });
    expect(emptyT02.status).toBe(201);
    expect(emptyT02.body.bearer).toEqual(expect.any(String));
    expect(emptyT02.body).not.toHaveProperty("entries");
  });

  it("página real /app/setup/:code: GET, consumo único, alvo vinculado", async () => {
    const client = request.agent(runtime.app);
    const matriz = await client
      .post("/api/admin/login")
      .set(origin)
      .send({ email: fixture.matriz.email, password: fixture.password });
    expect(matriz.status).toBe(200);
    const granted = await runtime.persona.issueClientGrant({
      clientId: fixture.matriz.clientId,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [fixture.vendasOwnedId],
    });
    const listed = await client
      .get(GESTAO_PEDIDOS_PATHS.pedidos(fixture.matriz.clientId))
      .set(origin)
      .set("x-csrf-token", matriz.body.csrfToken as string);
    let pending = inboxItems(listed.body).find((row) => row.agentId === fixture.vendasOwnedId);
    if (pending === undefined) {
      const asked = await client
        .post(GESTAO_PEDIDOS_PATHS.pedidos(fixture.matriz.clientId))
        .set(origin)
        .set("x-csrf-token", matriz.body.csrfToken as string)
        .send({
          attemptId: randomUUID(),
          agentId: fixture.vendasOwnedId,
          action: "request",
          requestId: null,
          expectedRevision: null,
        });
      expect(asked.status).toBe(200);
      const owner = request.agent(runtime.app);
      const gestao = await owner
        .post("/api/gestao/login")
        .set(origin)
        .send({ email: fixture.agentOwner.email, password: fixture.password });
      const inbox = await owner
        .get(GESTAO_PEDIDOS_PATHS.inbox)
        .set(origin)
        .set("x-csrf-token", gestao.body.csrfToken as string);
      pending = inboxItems(inbox.body).find((row) => row.agentId === fixture.vendasOwnedId);
      expect(pending?.requestId).toEqual(expect.any(String));
      if (pending === undefined) {
        throw new Error("caixa M03 sem pedido para o setup");
      }
      const decided = await owner
        .post(GESTAO_PEDIDOS_PATHS.decisao(pending.requestId))
        .set(origin)
        .set("x-csrf-token", gestao.body.csrfToken as string)
        .send({
          attemptId: randomUUID(),
          expectedRevision: pending.revision,
          decision: "approve",
          publicRoundRef: pending.publicRoundRef,
        });
      expect(decided.status).toBe(200);
    }
    const started = parseMcpPayload(
      await client
        .post("/mcp")
        .set(origin)
        .set("Authorization", `Bearer ${granted.bearer}`)
        .set("Accept", mcpAccept)
        .set("Content-Type", "application/json")
        .send(
          rpc("tools/call", {
            name: "iniciar_cadastro_fonte",
            arguments: {
              requestId: pending.requestId,
              accountRef: granted.accountRef,
              agentId: fixture.vendasOwnedId,
            },
          }),
        ),
    );
    const setupUrl = String(toolJson(started).url ?? "");
    expect(setupUrl).toContain("/app/setup/");
    const parsed = new URL(setupUrl);
    const code = parsed.pathname.split("/").pop() ?? "";
    const csrf = parsed.hash.slice(1);
    const page = await request(runtime.app).get(`/app/setup/${code}`).set(origin);
    expect(page.status).toBe(200);
    expect(page.text).toContain("Cadastrar uma nova base");
    expect(page.text).toContain(fixture.vendasOwnedId);
    const consumed = await request(runtime.app)
      .post(`/app/setup/${code}`)
      .set(origin)
      .type("form")
      .send({
        csrf,
        ownerEmail: fixture.matriz.email,
        ownerPassword: fixture.password,
        name: "Vendas Sul I02",
        purpose: "Fixture isolada",
        environment: "test",
        agentId: fixture.vendasOwnedId,
        dialect: "mssql",
        email: fixture.matriz.email,
        password: fixture.password,
        clientToken: "token-sintetico-i02",
      });
    expect(consumed.status).toBe(200);
    expect(consumed.text).toContain("Configuração concluída");
    const replay = await request(runtime.app)
      .post(`/app/setup/${code}`)
      .set(origin)
      .type("form")
      .send({
        csrf,
        ownerEmail: fixture.matriz.email,
        ownerPassword: fixture.password,
        name: "Replay",
        purpose: "Não deve gravar",
        environment: "test",
        agentId: fixture.vendasOwnedId,
        dialect: "mssql",
        email: fixture.matriz.email,
        password: fixture.password,
        clientToken: "token-sintetico-i02",
      });
    expect(replay.status).toBe(400);
    expect(readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8")).not.toContain(
      "createGestaoI01App",
    );
  });
});
