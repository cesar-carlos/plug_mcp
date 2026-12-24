import { randomUUID } from "node:crypto";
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
