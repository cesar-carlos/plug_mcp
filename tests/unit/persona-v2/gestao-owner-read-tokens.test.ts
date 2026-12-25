import { randomUUID } from "node:crypto";
import express from "express";
import requestHttp from "supertest";
import { registerGestaoMcpRoutes } from "../../../src/infrastructure/mcp/gestao-http.js";
import { registerGlobalAdmin } from "../../../src/infrastructure/http/gestao-global-admin.js";
import { registerOwnerReadTokenRoutes } from "../../../src/infrastructure/http/gestao-owner-read-tokens.js";
import { globalActions } from "../../../src/application/persona-v2/gestao-global-admin.js";
import type { GestaoWebSessions } from "../../../src/application/persona-v2/gestao-web-sessions.js";
import { z } from "zod";
import { ownerClientActions } from "../../../src/application/persona-v2/gestao-owner-clients.js";
import { expect, it, vi } from "vitest";
import {
  OwnerReadTokens,
  type OwnerReadHub,
} from "../../../src/application/persona-v2/gestao-owner-read-tokens.js";
import {
  createManagementGrantProof,
  opaqueAccountRef,
} from "../../../src/application/persona-v2/gestao/grant-proof.js";
import { HubManagementGrants } from "../../../src/infrastructure/plug-server/gestao-grants.adapter.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { MemoryGestaoCredentialRepository } from "../../../src/infrastructure/persistence/memory/memory-gestao-user.js";

function fixture(extraAgents: string[] = []) {
  const actor = { userId: randomUUID(), expiresAt: new Date(Date.now() + 600000) };
  const agentId = randomUUID(),
    grantId = randomUUID();
  const intent = {
    attemptId: randomUUID(),
    name: "Gestão",
    actions: ["listar_meus_agentes"],
    agentIds: [agentId, ...extraAgents],
    expiresAt: actor.expiresAt.toISOString(),
  };
  const hub: OwnerReadHub = {
    issue: vi.fn(async () => ({
      grantId,
      proof: createManagementGrantProof(),
      grant: {
        grantId,
        accountRef: opaqueAccountRef("user", actor.userId),
        agentIds: [agentId, ...extraAgents],
        actions: ["consultar" as const],
        clientId: null,
        revision: 1,
        newIds: false,
        expiresAt: intent.expiresAt,
      },
    })),
    revoke: vi.fn(async () => undefined),
    agents: vi.fn(async () => [{ agentId, name: "A" }]),
    requests: vi.fn(async () => []),
  };
  const repo = new MemoryGestaoCredentialRepository();
  const crypto = new NodeCryptoAdapter("a".repeat(64), "initial");
  const create = (origin = "https://mcp.fixture.test", now = () => new Date(), prepare = false) =>
    new OwnerReadTokens(repo, crypto, hub, "https://hub.fixture.test", origin, now, prepare);
  return { actor, hub, create, intent, tokens: create(), agentId };
}

it("recusa escopo vazio, ferramenta de decisão e prazo ausente antes de pedir uma prova", async () => {
  const { actor, hub, tokens, intent } = fixture();
  for (const change of [
    { actions: [] },
    { actions: ["preparar_decisao_de_acesso"] },
    { agentIds: [] },
    { expiresAt: null },
  ]) {
    await expect(tokens.issue(actor, "access", { ...intent, ...change })).rejects.toThrow();
  }
  expect(hub.issue).not.toHaveBeenCalled();
});

it("encerra a autorização do diretório em 15 minutos mesmo com o token ainda válido", async () => {
  const { actor, agentId, hub, intent, create } = fixture();
  let now = Date.now();
  const admin = { ...actor, admin: true, expiresAt: new Date(now + 3600000) };
  intent.expiresAt = admin.expiresAt.toISOString();
  hub.admin = vi.fn(async () => ({ admin: true }));
  const tokens = create(undefined, () => new Date(now), true);
  const issued = await tokens.issue(admin, "access", {
    ...intent,
    actions: ["consultar_diretorio_global"],
  });
  const read = vi.fn(async () => {
    throw Error("consulta inesperada");
  });
  const end = await tokens.setDirectory(admin, issued.tokenId, 1, {
    sessionId: "a".repeat(43),
    validate: async () => undefined,
    read,
  });
  now += 900000;
  expect(end).toBe(new Date(now).toISOString());
  await tokens.authorize(issued.bearer);
  await expect(
    tokens.authorize(issued.bearer, {
      name: "consultar_diretorio_global",
      arguments: { kind: "agents", search: agentId },
    }),
  ).rejects.toThrow("Autorizar IA nesta sessão");
  expect(read).not.toHaveBeenCalled();
});

it("limita as sete ferramentas à sessão consentida e confirma apenas no navegador", async () => {
  const { actor, agentId, hub, intent, create } = fixture();
  const admin = { ...actor, admin: true };
  hub.admin = vi.fn(async () => ({ admin: true }));
  const tokens = create(undefined, undefined, true);
  const issued = await tokens.issue(admin, "access", { ...intent, actions: globalActions });
  const other = randomUUID(),
    ownerId = randomUUID(),
    newOwnerId = randomUUID(),
    userId = randomUUID(),
    clientId = randomUUID(),
    installationId = randomUUID();
  const revision = "a".repeat(64),
    timestamp = "2026-02-03T00:00:00.000Z";
  const rows: Record<string, unknown[]> = {
    agents: [agentId, other].map((id) => ({
      id,
      status: "inactive",
      label: "privado",
      ownerId,
      revision,
    })),
    registrations: [{ id: userId, status: "pending", label: "private@fixture.test", revision }],
    users: [ownerId, newOwnerId].map((id) => ({
      id,
      status: "active",
      label: "private@fixture.test",
      revision,
    })),
    devices: [
      {
        id: installationId,
        status: "subscribed",
        label: clientId,
        ownerId: clientId,
        revision: timestamp,
        endpoint: "private",
      },
    ],
    audit: [agentId, other].map((id) => ({
      id: randomUUID(),
      agentId: id,
      status: "admin",
      label: "agent.transferred",
      revision: timestamp,
      payloadJson: "private",
    })),
  };
  const sessionId = "a".repeat(43);
  let live = true;
  const sessions = {
    readGestao: async () => ({ ...admin, admin: live }),
    readAsOwner: async (_: string, read: (access: string) => Promise<unknown>) => read("jwt"),
  } as unknown as GestaoWebSessions;
  const writes: string[] = [];
  let duringRead: (() => Promise<void>) | undefined;
  const http = vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (init?.method === "POST") {
      writes.push(u.pathname);
      return new Response(null, { status: 204 });
    }
    const kind = u.searchParams.get("kind") ?? u.pathname.split("/").at(-1)!;
    const items = rows[kind]!;
    await duringRead?.();
    return Response.json({
      success: true,
      data: { page: 1, pageSize: 20, total: items.length, items },
    });
  });
  const app = express();
  app.use(express.json());
  registerGlobalAdmin(
    app,
    sessions,
    "https://hub.fixture.test",
    "https://mcp.fixture.test",
    false,
    new NodeCryptoAdapter("a".repeat(64), "initial"),
    tokens,
    undefined,
    http as unknown as typeof fetch,
  );
  registerOwnerReadTokenRoutes(app, tokens, sessions, false);
  registerGestaoMcpRoutes(app, { ownerReads: tokens, publicBaseUrl: "https://mcp.fixture.test" });
  app.use(
    (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.sendStatus(403);
    },
  );
  const post = (path: string, data: object, sid = sessionId) =>
    requestHttp(app)
      .post("/api/gestao/" + path)
      .set("Cookie", "persona_gestao=" + sid)
      .send(data);
  const authorize = (enabled: boolean, expectedVersion = 1) =>
    post("tokens/" + issued.tokenId + "/diretorio", { expectedVersion, enabled });
  const call = (name: string, args: object = {}) =>
    tokens.authorize(issued.bearer, { name, arguments: args });
  const consult = () => call("consultar_diretorio_global", { kind: "agents" });
  const list = await requestHttp(app)
    .post("/mcp/gestao")
    .set("Host", "mcp.fixture.test")
    .set("Authorization", "Bearer " + issued.bearer)
    .send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    .expect(200);
  expect(
    z
      .object({ result: z.object({ tools: z.array(z.object({ name: z.string() })) }) })
      .parse(list.body)
      .result.tools.map((t) => t.name),
  ).toEqual(globalActions);
  const descriptions = z
    .object({
      result: z.object({ tools: z.array(z.object({ name: z.string(), description: z.string() })) }),
    })
    .parse(list.body).result.tools;
  for (const [name, instruction] of Object.entries({
    consultar_diretorio_global: "kind=registrations",
    consultar_auditoria_global: "nextPage",
    listar_dispositivos_globais: "installationId",
    preparar_decisao_cadastro: "userId",
    preparar_transferencia_agente: "newOwnerId",
    preparar_reativacao_agente: "agentId",
    preparar_revogacao_dispositivo: "listar_dispositivos_globais",
  })) {
    const help = descriptions.find((tool) => tool.name === name)?.description;
    expect(help).toContain(instruction);
    expect(help).toContain("Tokens cadastrados");
  }
  await expect(consult()).rejects.toThrow();
  const prompt = await requestHttp(app)
    .post("/mcp/gestao")
    .set("Host", "mcp.fixture.test")
    .set("Authorization", "Bearer " + issued.bearer)
    .send({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "consultar_diretorio_global", arguments: { kind: "agents" } },
    })
    .expect(200);
  expect(prompt.headers["www-authenticate"]).toBeUndefined();
  expect(prompt.body).toMatchObject({
    result: {
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("Autorizar IA nesta sessão") }],
    },
  });
  await authorize(true, 2).expect(403);
  live = false;
  await authorize(true).expect(403);
  live = true;
  expect(http).not.toHaveBeenCalled();
  await authorize(true).expect(200);
  expect(await tokens.list(admin, sessionId)).toMatchObject([
    { directoryUntil: actor.expiresAt.toISOString() },
  ]);
  expect(await tokens.list(admin, "different")).toMatchObject([{ directoryUntil: null }]);
  expect((await consult()).result).toMatchObject({ items: [{ id: agentId, revision }] });
  expect((await call("consultar_auditoria_global")).result).toMatchObject({
    items: [{ agentId, eventType: "agent.transferred" }],
  });
  expect((await call("listar_dispositivos_globais")).result).toMatchObject({
    items: [{ installationId, clientId }],
  });
  for (const result of [
    await call("consultar_diretorio_global", { kind: "registrations" }),
    await call("listar_dispositivos_globais"),
    await call("consultar_auditoria_global"),
  ]) {
    expect(JSON.stringify(result)).not.toMatch(/private|fixture\.test|endpoint|payloadJson/);
  }
  await expect(
    call("consultar_diretorio_global", { kind: "users", search: "private@fixture.test" }),
  ).rejects.toThrow();
  await expect(
    call("preparar_transferencia_agente", { revision, agentId: other, newOwnerId }),
  ).rejects.toThrow();
  await expect(
    call("preparar_status_usuario", {
      kind: "registration",
      revision,
      userId,
      decision: "approve",
    }),
  ).rejects.toThrow();
  const proposals = [
    ["preparar_decisao_cadastro", { revision, userId, decision: "approve" }],
    ["preparar_reativacao_agente", { revision, agentId }],
    ["preparar_transferencia_agente", { revision, agentId, newOwnerId }],
    ["preparar_revogacao_dispositivo", { revision: timestamp, installationId, clientId }],
  ] as const;
  const codes: string[] = [];
  for (const [name, args] of proposals) {
    const { review } = z.object({ review: z.string() }).parse((await call(name, args)).result);
    codes.push(review);
    await post("global/previa", { review }, "b".repeat(43)).expect(403);
    await post("global/previa", { review }).expect(200);
  }
  expect(writes).toEqual([]);
  const preview = () => post("global/previa", { review: codes[0] });
  const ticket = z.object({ ticket: z.string() }).parse((await preview().expect(200)).body).ticket;
  const confirm = () => post("global/confirmar", { ticket, confirmed: true });
  await confirm().expect(200);
  await confirm().expect(403);
  expect(writes).toEqual(["/api/v1/admin/registrations/" + userId + "/decision"]);
  await authorize(false).expect(200);
  await expect(consult()).rejects.toThrow();
  await authorize(true).expect(200);
  await preview().expect(403);
  duringRead = async () => {
    await authorize(false).expect(200);
  };
  await expect(consult()).rejects.toThrow();
  duringRead = undefined;
  await authorize(true).expect(200);
  live = false;
  await expect(consult()).rejects.toThrow();
  live = true;
  await tokens.reduce(admin, issued.tokenId, {
    expectedVersion: 1,
    actions: ["consultar_diretorio_global"],
    agentIds: [agentId],
  });
  await expect(consult()).rejects.toThrow();
});

it("recusa preparação global isolada, misturada ou com a função desabilitada", async () => {
  const { actor, intent, hub, tokens } = fixture();
  hub.admin = vi.fn(async () => ({ admin: true }));
  for (const actions of [
    ["preparar_reativacao_agente"],
    ["consultar_diretorio_global", "preparar_revogacao_dispositivo"],
    ["consultar_diretorio_global", "listar_meus_agentes"],
    ["consultar_diretorio_global", "preparar_reativacao_agente"],
  ]) {
    await expect(
      tokens.issue({ ...actor, admin: true }, "jwt", { ...intent, actions }),
    ).rejects.toThrow();
  }
  expect(hub.issue).not.toHaveBeenCalled();
});

async function reviewFixture() {
  const { actor, hub, create, agentId, intent, tokens: disabled } = fixture();
  const request = { requestId: randomUUID(), expectedRevision: 5 };
  const item = {
    agentId,
    requestId: request.requestId,
    revision: 5,
    estado: "pending" as const,
    roundId: randomUUID(),
    reviewAllowed: true as const,
  };
  const review = vi.fn(async () => item);
  hub.review = review;
  const issue = vi.mocked(hub.issue).getMockImplementation()!;
  vi.mocked(hub.issue).mockImplementation(async (...args) => {
    const receipt = await issue(...args);
    return { ...receipt, grant: { ...receipt.grant, actions: args[2].actions } };
  });
  const tokens = create(undefined, undefined, true);
  const name = "preparar_decisao_de_acesso";
  const call = { name, arguments: request };
  const body = { ...intent, actions: [name, "listar_solicitacoes_recebidas"] };
  await expect(disabled.issue(actor, "access", body)).rejects.toThrow();
  const { bearer, tokenId } = await tokens.issue(actor, "access", body);
  return { tokens, create, actor, hub, review, item, request, call, bearer, tokenId, disabled };
}

it("prepara somente revisão, recusa decisão pela IA, pedido alheio e revisão desatualizada", async () => {
  const { tokens, hub, review, item, request, call, bearer, disabled } = await reviewFixture();
  expect(vi.mocked(hub.issue).mock.calls[0]?.[2].actions).toEqual([
    "consultar",
    "preparar_decisao",
  ]);
  await tokens.authorize(bearer);
  expect(review).not.toHaveBeenCalled();
  await expect(disabled.authorize(bearer, call)).rejects.toThrow();
  await expect(
    tokens.authorize(bearer, { ...call, arguments: { ...request, decision: "approve" } }),
  ).rejects.toThrow();
  await expect(
    tokens.authorize(bearer, { ...call, arguments: { ...request, expectedRevision: 4 } }),
  ).rejects.toThrow();
  review.mockResolvedValueOnce({ ...item, agentId: randomUUID() });
  await expect(tokens.authorize(bearer, call)).rejects.toThrow();
  review.mockResolvedValueOnce({ ...item, requestId: randomUUID() });
  await expect(tokens.authorize(bearer, call)).rejects.toThrow();
});

it("link de revisão exige mesmo titular, token, rodada e prazo inclusive após reinício", async () => {
  const { tokens, create, actor, review, item, request, call, bearer, tokenId } =
    await reviewFixture();
  const { result } = await tokens.authorize(bearer, call);
  if (!result || !("url" in result)) throw Error("link ausente");
  const url = new URL(result.url);
  expect(url.pathname).toBe("/app/");
  expect(url.search).toBe("");
  expect(result.url).not.toContain(bearer);
  expect(result.url).not.toContain(item.roundId);
  const code = new URLSearchParams(url.hash.split("?")[1]).get("review")!;
  await create(undefined, undefined, true).verifyReview(actor.userId, code, request);
  await expect(tokens.verifyReview(randomUUID(), code, request)).rejects.toThrow();
  await expect(tokens.verifyReview(actor.userId, code + "x", request)).rejects.toThrow();
  await expect(
    tokens.verifyReview(actor.userId, code, { ...request, expectedRevision: 6 }),
  ).rejects.toThrow();
  await expect(
    create(undefined, () => new Date(result.expiresAt), true).verifyReview(
      actor.userId,
      code,
      request,
    ),
  ).rejects.toThrow();
  review.mockResolvedValueOnce({ ...item, roundId: randomUUID() });
  await expect(tokens.verifyReview(actor.userId, code, request)).rejects.toThrow();
  review.mockImplementationOnce(async () => {
    await tokens.reduce(actor, tokenId, {
      expectedVersion: 1,
      actions: ["listar_solicitacoes_recebidas"],
      agentIds: [item.agentId],
    });
    return item;
  });
  await expect(tokens.verifyReview(actor.userId, code, request)).rejects.toThrow();
  await expect(tokens.authorize(bearer, call)).rejects.toThrow();
});

it("vincula a origem e o prazo e recusa chamadas não delegadas sem buscar dados", async () => {
  const { actor, hub, tokens, intent, create } = fixture();
  const { bearer, tokenId } = await tokens.issue(actor, "access", intent);
  await expect(
    tokens.authorize(bearer, { name: "listar_solicitacoes_recebidas" }),
  ).rejects.toThrow();
  await expect(create("https://outra.fixture.test").authorize(bearer)).rejects.toThrow();
  await expect(create(undefined, () => actor.expiresAt).authorize(bearer)).rejects.toThrow();
  await expect(
    tokens.revoke({ ...actor, userId: randomUUID() }, "access", tokenId),
  ).rejects.toThrow();
  expect(hub.agents).not.toHaveBeenCalled();
  expect(hub.requests).not.toHaveBeenCalled();
  expect(hub.revoke).not.toHaveBeenCalled();
});

it("consulta só o subconjunto OAuth e bloqueia renovação ampliada ou com preparação", async () => {
  const { actor, hub, tokens, intent, agentId } = fixture([randomUUID()]);
  const { tokenId } = await tokens.issue(actor, "access", {
    ...intent,
    actions: ["listar_solicitacoes_recebidas", "listar_meus_agentes"],
  });
  const selection = { accountLinkIds: [], actions: ["listar_meus_agentes"], agentIds: [agentId] };
  await tokens.verifyOwner(tokenId, 1, actor.userId, selection);
  expect(hub.requests).not.toHaveBeenCalled();
  expect(vi.mocked(hub.agents).mock.calls[0]?.[0].grant.agentIds).toEqual([agentId]);
  for (const change of [
    { agentIds: [randomUUID()] },
    { accountLinkIds: [randomUUID()] },
    { actions: ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"] },
  ])
    await expect(
      tokens.verifyOwner(tokenId, 1, actor.userId, { ...selection, ...change }),
    ).rejects.toThrow();
  expect(hub.agents).toHaveBeenCalledTimes(1);
});

it("recusa dados de outra concessão e a entrega após revogação concorrente", async () => {
  const { actor, hub, tokens, intent, agentId } = fixture();
  const { bearer, tokenId } = await tokens.issue(actor, "access", intent);
  const call = { name: "listar_meus_agentes" };
  vi.mocked(hub.agents).mockResolvedValueOnce([{ agentId: randomUUID(), name: "B" }]);
  await expect(tokens.authorize(bearer, call)).rejects.toThrow();
  vi.mocked(hub.agents).mockImplementationOnce(async () => {
    await tokens.revoke(actor, "access", tokenId);
    return [{ agentId, name: "A" }];
  });
  await expect(tokens.authorize(bearer, call)).rejects.toThrow();
  expect(hub.agents).toHaveBeenCalledTimes(2);
});

it("preserva recusa local quando o hub não confirma a revogação", async () => {
  const { actor, hub, tokens, intent } = fixture();
  const { bearer, tokenId } = await tokens.issue(actor, "access", intent);
  vi.mocked(hub.revoke).mockRejectedValueOnce(new Error("offline"));
  await expect(tokens.revoke(actor, "access", tokenId)).rejects.toThrow("offline");
  await expect(tokens.authorize(bearer)).rejects.toThrow();
  expect(hub.agents).not.toHaveBeenCalled();
});

it("reduz agentes e ações sem trocar a prova ou aceitar ampliação, versão obsoleta e troca de titular", async () => {
  const removed = randomUUID();
  const { actor, tokens, intent, hub, agentId } = fixture([removed]);
  const issued = { ...intent, actions: [...intent.actions, "listar_solicitacoes_recebidas"] };
  const { tokenId, bearer } = await tokens.issue(actor, "access", issued);
  const body = { actions: issued.actions, agentIds: [agentId], expectedVersion: 1 };
  for (const change of [
    { agentIds: [removed, agentId] },
    { agentIds: [randomUUID()] },
    { actions: [] },
    { expiresAt: issued.expiresAt },
    { agentIds: [agentId, agentId] },
  ]) {
    await expect(tokens.reduce(actor, tokenId, { ...body, ...change })).rejects.toThrow();
  }
  await expect(tokens.reduce({ ...actor, userId: randomUUID() }, tokenId, body)).rejects.toThrow();
  await tokens.reduce(actor, tokenId, body);
  await expect(
    tokens.reduce(actor, tokenId, { ...body, actions: intent.actions }),
  ).rejects.toMatchObject({ code: "OPERATION_CONFLICT" });
  await expect(
    tokens.reduce(actor, tokenId, {
      ...body,
      actions: intent.actions,
      expectedVersion: 2,
      agentIds: [removed],
    }),
  ).rejects.toThrow();
  await tokens.reduce(actor, tokenId, { ...body, actions: intent.actions, expectedVersion: 2 });
  const allowed = await tokens.authorize(bearer);
  expect(allowed.selection.actions).toEqual(intent.actions);
  const grant = vi.mocked(hub.agents).mock.calls[0]![0].grant;
  expect(grant.agentIds).toEqual([agentId]);
  expect(hub.issue).toHaveBeenCalledTimes(1);
  expect(hub.revoke).not.toHaveBeenCalled();
  await tokens.revoke(actor, "access", tokenId);
  expect(hub.revoke).toHaveBeenCalledWith("access", "owner", grant.grantId);
  await expect(tokens.authorize(bearer)).rejects.toThrow();
  expect(await tokens.list(actor)).toMatchObject([
    { tokenId, agentIds: [agentId], actions: intent.actions, revokedAt: expect.any(String) },
  ]);
});

it("recusa resultado em trânsito após redução e filtra a próxima chamada antes da paginação", async () => {
  const removed = randomUUID();
  const { actor, tokens, intent, hub, agentId } = fixture([removed]);
  const { tokenId, bearer } = await tokens.issue(actor, "access", intent);
  vi.mocked(hub.agents).mockImplementationOnce(async () => {
    await tokens.reduce(actor, tokenId, {
      actions: intent.actions,
      agentIds: [agentId],
      expectedVersion: 1,
    });
    return [{ agentId, name: "A" }];
  });
  await expect(tokens.authorize(bearer)).rejects.toThrow();
  vi.mocked(hub.agents).mockResolvedValueOnce([{ agentId: removed, name: "B" }]);
  await expect(tokens.authorize(bearer)).rejects.toThrow();
  expect(vi.mocked(hub.agents).mock.calls[1]![0].grant.agentIds).toEqual([agentId]);
});

it("envia a seleção reduzida ao Hub nas duas leituras e rejeita páginas fora do recorte", async () => {
  const { actor, hub, tokens, intent, agentId } = fixture([randomUUID()]);
  const { tokenId, bearer } = await tokens.issue(actor, "access", intent);
  await tokens.reduce(actor, tokenId, {
    actions: intent.actions,
    agentIds: [agentId],
    expectedVersion: 1,
  });
  await tokens.authorize(bearer);
  const ctx = vi.mocked(hub.agents).mock.calls[0]![0];
  const send = vi.fn<typeof fetch>(async () =>
    Response.json({ items: [], offset: 0, limit: 1, total: 0 }),
  );
  const adapter = new HubManagementGrants(
    "https://hub.fixture.test",
    "https://mcp.fixture.test",
    send,
  );
  await adapter.agents(ctx, 0, 1);
  await adapter.requests(ctx, 0, 1);
  expect(send).toHaveBeenCalledTimes(2);
  for (const [url, options] of send.mock.calls) {
    expect(String(url)).not.toContain(agentId);
    expect(new Headers(options?.headers).get("X-MCP-Agent-Ids")).toBe(agentId);
  }
  send.mockResolvedValueOnce(
    Response.json({
      items: [{ agentId: intent.agentIds[1], name: "B" }],
      offset: 0,
      limit: 1,
      total: 1,
    }),
  );
  await expect(adapter.agents(ctx, 0, 1)).rejects.toMatchObject({ httpStatus: 403 });
});

it("exige Admin atual, separa ferramentas globais, filtra dados e invalida proposta revogada", async () => {
  const { actor, hub, tokens, intent, agentId } = fixture();
  const scope = {
    ...intent,
    actions: [
      "consultar_catalogo_global",
      "preparar_desativacao_agente",
      "consultar_metricas_do_hub",
    ],
  };
  const agent = {
    name: "A",
    agentId,
    status: "active",
    document: "private",
    links: 1,
    updatedAt: new Date().toISOString(),
    profileVersion: 3,
  };
  const admin = { ...actor, admin: true };
  let active = true;
  hub.admin = vi.fn(async (_ctx, query) => {
    if (!active) throw new Error("revoked");
    if (query.kind === "verify") return { admin: true };
    if (query.kind === "catalog") return { items: [agent] };
    if (query.kind === "metrics")
      return {
        counters: {
          loginBlockedTotal: 1,
          refreshBlockedTotal: 2,
          socketBlockedTotal: 3,
          adminUserStatusSetTotal: 4,
          secret: "private",
        },
      };
    return agent;
  });
  await expect(tokens.issue(actor, "access", scope)).rejects.toThrow();
  await expect(
    tokens.issue(admin, "access", { ...scope, actions: [...scope.actions, "listar_meus_agentes"] }),
  ).rejects.toThrow();
  expect(hub.issue).not.toHaveBeenCalled();
  const { bearer, tokenId } = await tokens.issue(admin, "access", scope);
  expect(vi.mocked(hub.issue).mock.calls[0]?.[2].profile).toBe("admin");
  expect((await tokens.authorize(bearer)).selection.actions).toEqual(scope.actions);
  await expect(
    tokens.authorize(bearer, {
      name: "preparar_status_usuario",
      arguments: { userId: randomUUID(), status: "blocked" },
    }),
  ).rejects.toThrow();
  await expect(
    tokens.authorize(bearer, {
      name: "preparar_desativacao_agente",
      arguments: { agentId: randomUUID() },
    }),
  ).rejects.toThrow();
  expect((await tokens.authorize(bearer, { name: "consultar_catalogo_global" })).result).toEqual({
    items: [{ agentId, name: "A", status: "active" }],
  });
  expect(
    JSON.stringify((await tokens.authorize(bearer, { name: "consultar_metricas_do_hub" })).result),
  ).not.toContain("private");
  const { result } = await tokens.authorize(bearer, {
    name: "preparar_desativacao_agente",
    arguments: { agentId },
  });
  if (!result || !("review" in result)) throw new Error("missing review");
  await expect(tokens.verifyGlobalReview(randomUUID(), result.review)).rejects.toThrow();
  await expect(tokens.verifyGlobalReview(actor.userId, result.review)).resolves.toEqual({
    agentId,
  });
  agent.links++;
  await expect(tokens.verifyGlobalReview(actor.userId, result.review)).rejects.toThrow();
  agent.links--;
  active = false;
  await expect(tokens.authorize(bearer)).rejects.toThrow();
  active = true;
  await tokens.revoke(admin, "access", tokenId);
  await expect(tokens.verifyGlobalReview(actor.userId, result.review)).rejects.toThrow();
});

async function clientFixture() {
  const { actor, hub, create, agentId, intent, tokens: disabled } = fixture();
  const clientId = randomUUID();
  const row = { clientId, status: "pending", version: "1.12345" };
  const link = { clientId, agentId, status: "active", version: new Date().toISOString() };
  const ownerClients = vi.fn<NonNullable<OwnerReadHub["ownerClients"]>>(async (_ctx, q) => ({
    items: ["agentId" in q ? link : row],
    offset: q.offset,
    limit: q.limit,
  }));
  hub.ownerClients = ownerClients;
  const issue = vi.mocked(hub.issue).getMockImplementation()!;
  vi.mocked(hub.issue).mockImplementation(async (...args) => {
    const receipt = await issue(...args);
    return { ...receipt, grant: { ...receipt.grant, actions: args[2].actions } };
  });
  const tokens = create(undefined, undefined, true);
  const body = { ...intent, actions: [...ownerClientActions] };
  const { bearer, tokenId } = await tokens.issue(actor, "access", body);
  const call = { name: "preparar_manutencao_cliente", arguments: { clientId, action: "approve" } };
  return {
    body,
    bearer,
    tokens,
    tokenId,
    actor,
    agentId,
    clientId,
    row,
    link,
    hub,
    ownerClients,
    disabled,
    call,
    create,
  };
}
it("descobre ferramentas pessoais de clientes apenas no token autorizado, sem ampliar a concessão anterior", async () => {
  const { body, bearer, tokens, tokenId, actor, agentId, hub, disabled } = await clientFixture();
  expect(vi.mocked(hub.issue).mock.calls[0]?.[2].actions).toEqual([
    "consultar",
    "consultar_clientes",
    "consultar_vinculos",
  ]);
  const app = express();
  app.use(express.json());
  registerGestaoMcpRoutes(app, { ownerReads: tokens, publicBaseUrl: "https://mcp.fixture.test" });
  const list = () =>
    requestHttp(app)
      .post("/mcp/gestao")
      .set("Host", "mcp.fixture.test")
      .set("Authorization", "Bearer " + bearer)
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      .expect(200);
  const response = await list();
  expect(
    (response.body as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name),
  ).toEqual(ownerClientActions);
  for (const actions of [
    ["preparar_manutencao_cliente"],
    ["preparar_revogacao_acesso"],
    ["listar_meus_clientes", "consultar_catalogo_global"],
  ]) {
    await expect(tokens.issue(actor, "access", { ...body, actions })).rejects.toThrow();
  }
  await expect(disabled.issue(actor, "access", body)).rejects.toThrow();
  expect(hub.issue).toHaveBeenCalledTimes(1);
  const actions = ["listar_meus_clientes"];
  await tokens.reduce(actor, tokenId, { actions, agentIds: [agentId], expectedVersion: 1 });
  expect((await list()).body).toMatchObject({ result: { tools: [{ name: actions[0] }] } });
  await expect(
    tokens.reduce(actor, tokenId, {
      actions: body.actions,
      agentIds: [agentId],
      expectedVersion: 2,
    }),
  ).rejects.toThrow();
  await expect(
    tokens.authorize(bearer, { name: "listar_clientes_do_agente", arguments: { agentId } }),
  ).rejects.toThrow();
});
it("projeção de clientes e vínculos exige seleção antes da paginação, valida IDs e não expõe a versão", async () => {
  const { tokens, bearer, agentId, clientId, row, link, ownerClients } = await clientFixture();
  const links = { name: "listar_clientes_do_agente", arguments: { agentId, offset: 10, limit: 1 } };
  await expect(
    tokens.authorize(bearer, { ...links, arguments: { agentId: randomUUID() } }),
  ).rejects.toThrow();
  await expect(
    tokens.authorize(bearer, { ...links, arguments: { agentId, limit: 101 } }),
  ).rejects.toThrow();
  expect(ownerClients).not.toHaveBeenCalled();
  const { result } = await tokens.authorize(bearer, links);
  expect(result).toEqual({
    items: [{ agentId, clientId, status: "active" }],
    offset: 10,
    limit: 1,
    nextOffset: 11,
  });
  expect((await tokens.authorize(bearer, { name: "listar_meus_clientes" })).result).toEqual({
    items: [{ clientId, status: "pending" }],
    offset: 0,
    limit: 25,
    nextOffset: null,
  });
  const detail = { name: "consultar_meu_cliente", arguments: { clientId } };
  expect((await tokens.authorize(bearer, detail)).result).toEqual({
    items: [{ clientId, status: "pending" }],
    offset: 0,
    limit: 1,
    nextOffset: null,
  });
  for (const item of [
    { ...row, clientId: randomUUID() },
    { ...row, secret: "forbidden" },
    { ...row, version: "" },
  ]) {
    ownerClients.mockResolvedValueOnce({ items: [item], offset: 0, limit: 1 });
    await expect(tokens.authorize(bearer, detail)).rejects.toThrow();
  }
  ownerClients.mockResolvedValueOnce({
    items: [{ ...link, agentId: randomUUID() }],
    offset: 10,
    limit: 1,
  });
  await expect(tokens.authorize(bearer, links)).rejects.toThrow();
  const ctx = ownerClients.mock.calls[0]![0];
  const send = vi.fn<typeof fetch>(async () => Response.json({}));
  const adapter = new HubManagementGrants(
    "https://hub.fixture.test",
    "https://mcp.fixture.test",
    send,
  );
  const query = { kind: "links" as const, agentId, offset: 10, limit: 1 };
  await expect(
    adapter.ownerClients({ ...ctx, grant: { ...ctx.grant, actions: ["consultar"] } }, query),
  ).rejects.toThrow();
  await adapter.ownerClients(ctx, query);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0]).toBe(
    "https://hub.fixture.test/api/v1/management/owner-clients?kind=links&agentId=" +
      agentId +
      "&offset=10&limit=1",
  );
  expect(send.mock.calls[0]?.[1]).toMatchObject({
    method: "GET",
    headers: { "X-MCP-Agent-Ids": agentId, "X-MCP-Grant-Id": ctx.grantId },
  });
});
it("revisão da manutenção exige estado, vínculo, versão da proposta, titular e token ainda válidos", async () => {
  const {
    tokens,
    bearer,
    agentId,
    clientId,
    row,
    link,
    call,
    disabled,
    actor,
    create,
    tokenId,
    ownerClients,
  } = await clientFixture();
  await expect(
    tokens.authorize(bearer, { ...call, arguments: { clientId, action: "blocked" } }),
  ).rejects.toThrow();
  await expect(
    tokens.authorize(bearer, { ...call, arguments: { ...call.arguments, confirmed: true } }),
  ).rejects.toThrow();
  const { result } = await tokens.authorize(bearer, call);
  if (!result || !("review" in result)) throw Error("sem proposta");
  const { review } = result;
  expect(await tokens.verifyClientReview(actor.userId, review)).toMatchObject({
    change: call.arguments,
    expectedVersion: row.version,
  });
  await expect(tokens.verifyClientReview(randomUUID(), review)).rejects.toThrow();
  await expect(tokens.verifyClientReview(actor.userId, review + "x")).rejects.toThrow();
  await expect(
    create(undefined, () => new Date(result.expiresAt), true).verifyClientReview(
      actor.userId,
      review,
    ),
  ).rejects.toThrow();
  await expect(disabled.verifyClientReview(actor.userId, review)).rejects.toThrow();
  row.version = "1.12346";
  await expect(tokens.verifyClientReview(actor.userId, review)).rejects.toThrow();
  const proposal = (
    await tokens.authorize(bearer, {
      name: "preparar_revogacao_acesso",
      arguments: { agentId, clientId },
    })
  ).result;
  if (!proposal || !("review" in proposal)) throw Error("sem revogação");
  expect(await tokens.verifyClientReview(actor.userId, proposal.review)).toMatchObject({
    change: { action: "revoke", agentId, clientId },
    expectedVersion: link.version,
  });
  ownerClients.mockImplementationOnce(async () => {
    await tokens.reduce(actor, tokenId, {
      expectedVersion: 1,
      agentIds: [agentId],
      actions: ["listar_meus_clientes"],
    });
    return { items: [link], offset: 0, limit: 1 };
  });
  await expect(tokens.verifyClientReview(actor.userId, proposal.review)).rejects.toThrow();
});

it("gestor sem agente emite, reduz, rotaciona e verifica o token de cadastro sem ampliar outros escopos", async () => {
  const { actor, hub, create, intent } = fixture();
  const tokens = create(undefined, undefined, true);
  const ownerClients = vi.fn<NonNullable<OwnerReadHub["ownerClients"]>>(async (_ctx, q) => ({
    items: [],
    offset: q.offset,
    limit: q.limit,
  }));
  hub.ownerClients = ownerClients;
  const issue = vi.mocked(hub.issue).getMockImplementation()!;
  vi.mocked(hub.issue).mockImplementation(async (...args) => {
    const receipt = await issue(...args);
    return {
      ...receipt,
      grant: { ...receipt.grant, agentIds: args[2].agentIds, actions: args[2].actions },
    };
  });
  const actions = ["listar_meus_clientes", "consultar_meu_cliente", "preparar_manutencao_cliente"];
  const body = { ...intent, actions, agentIds: [] };
  for (const other of [
    "listar_meus_agentes",
    "listar_solicitacoes_recebidas",
    "listar_clientes_do_agente",
    "consultar_catalogo_global",
  ]) {
    await expect(
      tokens.issue(actor, "access", { ...body, actions: [...actions, other] }),
    ).rejects.toThrow();
  }
  const { tokenId, bearer } = await tokens.issue(actor, "access", body);
  expect((await tokens.list(actor))[0]).toMatchObject({ actions, agentIds: [] });
  expect((await tokens.authorize(bearer)).selection.actions).toEqual(actions);
  expect(hub.agents).not.toHaveBeenCalled();
  const ctx = ownerClients.mock.calls[0]![0];
  expect(ctx.grant.actions).toEqual(["consultar", "consultar_clientes"]);
  const send = vi.fn<typeof fetch>(async () => Response.json({ items: [], offset: 0, limit: 1 }));
  const adapter = new HubManagementGrants(
    "https://hub.fixture.test",
    "https://mcp.fixture.test",
    send,
  );
  await adapter.ownerClients(ctx, { kind: "clients", offset: 0, limit: 1 });
  expect(send.mock.calls[0]?.[1]?.headers).not.toHaveProperty("X-MCP-Agent-Ids");
  await tokens.verifyOwner(tokenId, 1, actor.userId, {
    actions: ["listar_meus_clientes"],
    agentIds: [],
    accountLinkIds: [],
  });
  await expect(
    tokens.reduce(actor, tokenId, {
      expectedVersion: 1,
      actions: ["listar_meus_clientes"],
      agentIds: intent.agentIds,
    }),
  ).rejects.toThrow();
  await tokens.reduce(actor, tokenId, {
    expectedVersion: 1,
    actions: ["listar_meus_clientes"],
    agentIds: [],
  });
  const assertCurrent = vi.fn<() => void>();
  const rotated = await tokens.rotate({ ...actor, assertCurrent }, tokenId, 2);
  expect(assertCurrent).toHaveBeenCalled();
  await expect(tokens.authorize(bearer)).rejects.toThrow();
  expect((await tokens.authorize(rotated.bearer)).selection.actions).toEqual([
    "listar_meus_clientes",
  ]);
});
