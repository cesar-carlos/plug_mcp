import { randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import {
  actionKey,
  PersonaActionReviews,
  type PublishedAgentAction,
} from "../../../src/application/persona-v2/gestao/action-reviews.js";
import { PersonaManagement } from "../../../src/application/persona-v2/gestao/persona-management.js";
import {
  createManagementGrantProof,
  opaqueAccountRef,
} from "../../../src/application/persona-v2/gestao/grant-proof.js";
import { MemoryGestaoVinculoStore } from "../../../src/infrastructure/persistence/memory/memory-gestao-vinculos.js";
import { HubManagementGrants } from "../../../src/infrastructure/plug-server/gestao-grants.adapter.js";
import type { PersonaTransaction } from "../../../src/domain/ports/persona-v2.port.js";
import type { GestaoConsentEntry } from "../../../src/domain/persona-v2/gestao-persistence.js";

const hubOrigin = "https://hub.test";
const mcpOrigin = "https://mcp.test";
const identity = {
  tokenId: randomUUID(),
  personaId: randomUUID(),
  tokenVersion: 2,
  personaVersion: 1,
};
const grantId = randomUUID();
const first = randomUUID();
const second = randomUUID();
const unlisted = randomUUID();
const attemptId = randomUUID();
const requestId = randomUUID();
const expiresAt = new Date(Date.now() + 3600000);
const oauth = { ...identity, grant: { id: randomUUID(), expiresAt: Date.now() + 300000 } };
const ref = {
  profile: "persona",
  originatorKind: "persona_token",
  originatorId: identity.tokenId,
  originatorVersion: 2,
} as const;
const { personaId } = identity;

async function fixture(actionsEnabled = false) {
  const catalog: PublishedAgentAction[] = [];
  const store = new MemoryGestaoVinculoStore();
  const add = async (actions: string[]) => {
    const id = randomUUID();
    const hubClientId = randomUUID();
    const grant = await store.saveAccountLink({
      id,
      hubClientId,
      hubOrigin,
      personaId,
      version: 1,
    });
    const data = { ...ref, accountLinkId: id };
    const proof = createManagementGrantProof();
    const action = {
      clientId: hubClientId,
      label: "Relatório",
      agentId: first,
      actionId: "resumo",
      definitionHash: "a".repeat(64),
    };
    if (actionsEnabled) catalog.push(action, { ...action, actionId: "other" });
    const row = await store.saveGrant({
      ...data,
      id: randomUUID(),
      personaId,
      userId: null,
      expiresAt,
      payload: {
        ...data,
        ...(actionsEnabled && actions.includes("preparar_acao")
          ? { actionKeys: [actionKey(action)] }
          : {}),
        actions,
        agentIds: [first, second],
        expiresAt: expiresAt.toISOString(),
        clientRead: {
          proof,
          hubOrigin,
          mcpOrigin,
          hubClientId,
          grantId: randomUUID(),
          accountRef: opaqueAccountRef("client", hubClientId),
          accountLinkVersion: 1,
        },
      },
    });
    return { accountRef: id, grant, localId: row.id, proof };
  };
  const a = await add([
    ...(actionsEnabled ? ["preparar_acao"] : []),
    "consultar",
    "solicitar",
    "reenviar",
    "solicitar_ids_novos",
  ]);
  const b = await add(["consultar"]);
  const ownerId = randomUUID();
  const permissions = { administrative: ["gerenciar_fontes"] };
  const token = {
    permissions,
    id: identity.tokenId,
    personaId,
    authorizationVersion: 2,
    revokedAt: null,
    expiresAt,
  };
  const tx = {
    gestaoVinculos: store,
    findOwnerById: () =>
      Promise.resolve({ id: ownerId, hubOrigin, hubClientId: a.grant.hubClientId }),
    authorization: () =>
      Promise.resolve({
        token,
        persona: { ownerId, id: personaId, authorizationVersion: 1, active: true },
        grant: {
          permissions,
          id: oauth.grant.id,
          personaId,
          tokenId: token.id,
          tokenVersion: 2,
          revokedAt: null,
          expiresAt,
        },
      }),
  } as unknown as PersonaTransaction;
  const send = vi.fn<typeof fetch>();
  const service = new PersonaManagement(
    { transaction: (_locks, fn) => fn(tx) },
    new HubManagementGrants(hubOrigin, mcpOrigin, send),
    hubOrigin,
    mcpOrigin,
    () => new Date(),
    new PersonaActionReviews(
      catalog,
      () => new Date(),
      async () => null,
    ),
  );
  const consent = (patch: Partial<GestaoConsentEntry> = {}) =>
    store.saveConsent({
      ...ref,
      id: oauth.grant.id,
      expiresAt,
      selection: {
        entries: [
          {
            grantId: a.localId,
            accountLinkId: a.accountRef,
            accountLinkVersion: 1,
            actions: ["consultar"],
            agentIds: [first],
            expiresAt: expiresAt.toISOString(),
            newAgentIds: "none",
            ...patch,
          },
        ],
      },
    });
  return { a, b, store, token, service, send, consent, tx, catalog };
}
const page = (items: unknown[], limit = 25) =>
  Response.json({ items, total: items.length, offset: 0, limit });

describe("persona H03 no runtime manual e OAuth", () => {
  it("autoriza a conta adicional selecionada sem confundir o titular nem ampliar o OAuth", async () => {
    const { a, b, service, send, tx, consent } = await fixture();
    const request = { agentId: first, accountRef: b.accountRef, requestId };
    const item = {
      agentId: first,
      requestId,
      clientId: b.grant.hubClientId,
      roundId: randomUUID(),
      revision: 2,
      estado: "approved",
      approvedActive: true,
    };
    send.mockResolvedValueOnce(page([item], 1));
    const bound = await service.readApprovedFor(identity, request);
    expect(bound).toMatchObject({ clientId: b.grant.hubClientId, localGrantId: b.localId });
    await service.assertApprovedFor(identity, bound!, tx);
    await consent({ accountLinkId: b.accountRef, grantId: b.localId });
    await expect(
      service.readApprovedFor(oauth, { ...request, accountRef: a.accountRef }),
    ).rejects.toThrow();
    await expect(service.readApprovedFor(oauth, { ...request, agentId: second })).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    send.mockResolvedValueOnce(page([{ ...item, clientId: a.grant.hubClientId }], 1));
    await expect(service.readApprovedFor(oauth, request)).rejects.toThrow();
    send.mockResolvedValueOnce(page([item], 1));
    expect(await service.readApprovedFor(oauth, request)).toEqual(bound);
  });
  it("vincula a referência aprovada somente à conta, concessão e agente selecionado", async () => {
    const { a, b, service, send, tx, consent } = await fixture();
    const input = { agentId: first, accountRef: a.accountRef, requestId };
    await expect(
      service.readApprovedFor(identity, { ...input, accountRef: b.grant.hubClientId }),
    ).rejects.toThrow();
    await expect(
      service.readApprovedFor(identity, { ...input, agentId: unlisted }),
    ).rejects.toThrow();
    await consent();
    await expect(service.readApprovedFor(oauth, { ...input, agentId: second })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    const item = {
      agentId: first,
      requestId,
      clientId: a.grant.hubClientId,
      roundId: randomUUID(),
      revision: 4,
      estado: "approved",
    };
    const bound = { ...item, accountRef: a.accountRef, localGrantId: a.localId };
    send.mockResolvedValueOnce(page([item], 1));
    await expect(service.readApprovedFor(identity, input)).rejects.toThrow();
    send.mockResolvedValueOnce(page([{ ...item, approvedActive: true }], 1));
    expect(await service.readApprovedFor(oauth, input)).toEqual(bound);
    expect(new Headers(send.mock.calls[1]![1]?.headers).get("X-MCP-Approved-Request")).toBe(
      requestId,
    );
    expect(new Headers(send.mock.calls[1]![1]?.headers).get("X-MCP-Agent-Ids")).toBe(first);
    await service.assertApprovedFor(oauth, bound, tx);
    await expect(
      service.assertApprovedFor(oauth, { ...bound, localGrantId: randomUUID() }, tx),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("revalida o acesso de cadastro antes da entrega e não consulta sem gerenciar_fontes", async () => {
    const { a, service, send, token } = await fixture();
    const input = { agentId: first, accountRef: a.accountRef, requestId };
    send.mockImplementationOnce(() => {
      token.permissions.administrative = [];
      return Promise.resolve(
        page(
          [
            {
              agentId: first,
              requestId,
              clientId: a.grant.hubClientId,
              roundId: randomUUID(),
              revision: 1,
              estado: "approved",
              approvedActive: true,
            },
          ],
          1,
        ),
      );
    });
    await expect(service.readApprovedFor(identity, input)).rejects.toThrow();
    await expect(service.readApprovedFor(identity, input)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("confere provas de contas separadas, ignora autorização remota recusada e não expõe provas", async () => {
    const { a, b, service, send } = await fixture();
    const access = await service.resolve(identity);
    send
      .mockResolvedValueOnce(page([], 1))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    const accounts = await access!.invoke("listar_contas_autorizadas", {});
    expect(accounts).toEqual([expect.objectContaining({ accountRef: a.accountRef })]);
    expect(JSON.stringify(accounts)).not.toContain("mgv1_");
    expect(send.mock.calls.map((c) => new Headers(c[1]?.headers).get("Authorization"))).toEqual([
      "Bearer " + a.proof,
      "Bearer " + b.proof,
    ]);
    const target = { accountRef: b.accountRef, agentId: first, attemptId };
    await expect(access!.invoke("solicitar_acesso_agente", target)).rejects.toThrow();
    await expect(
      access!.invoke("solicitar_acesso_agente", {
        ...target,
        accountRef: a.accountRef,
        clientId: b.grant.hubClientId,
      }),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("filtra antes da paginação, exige revisão e envia apenas o comando ao hub", async () => {
    const { a, service, send } = await fixture();
    const access = await service.resolve(identity);
    const arg = { accountRef: a.accountRef, agentId: first };
    const item = { requestId, agentId: first, revision: 4, estado: "pending" };
    send.mockResolvedValueOnce(page([item]));
    expect(await access!.invoke("consultar_pedidos_de_acesso", arg)).toMatchObject({
      items: [item],
    });
    expect(new Headers(send.mock.calls[0]![1]?.headers).get("X-MCP-Agent-Ids")).toBe(first);
    await expect(
      access!.invoke("reenviar_pedido_de_acesso", { ...arg, attemptId, requestId }),
    ).rejects.toThrow();
    send.mockResolvedValueOnce(
      Response.json({ attemptId, agentId: first, replayed: false, estado: "debounced" }),
    );
    await access!.invoke("reenviar_pedido_de_acesso", {
      ...arg,
      attemptId,
      requestId,
      expectedRevision: 4,
    });
    expect(JSON.parse(String(send.mock.calls[1]![1]?.body))).toEqual({
      action: "reenviar",
      agentId: first,
      attemptId,
      requestId,
      expectedRevision: 4,
    });
  });
  it("invalida a entrega se o token mudar durante a chamada sem repetir o POST", async () => {
    const { a, token, service, send } = await fixture();
    const access = await service.resolve(identity);
    send.mockImplementationOnce(() => {
      token.authorizationVersion++;
      return Promise.resolve(
        Response.json({ agentId: first, attemptId, replayed: false, estado: "pending" }),
      );
    });
    await expect(
      access!.invoke("solicitar_acesso_agente", {
        accountRef: a.accountRef,
        attemptId,
        agentId: first,
      }),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await service.resolve(identity)).toBeNull();
  });
  it.each([
    { grantId },
    { grantId: undefined },
    { accountLinkVersion: 2 },
    { expiresAt: new Date(0).toISOString() },
    { agentIds: [unlisted] },
  ])("nega consentimento antigo, fora do recorte ou sem prova %o", async (patch) => {
    const { consent, service } = await fixture();
    expect(await service.resolve(oauth)).toBeNull();
    await consent(patch);
    expect(await service.resolve(oauth)).toBeNull();
  });
  it("reduz ações no OAuth e interrompe depois de desvincular a conta", async () => {
    const { a, service, send, store, consent } = await fixture();
    await consent();
    const access = await service.resolve(oauth);
    expect(access!.tools).toEqual([
      "listar_contas_autorizadas",
      "listar_agentes_da_conta",
      "consultar_pedidos_de_acesso",
    ]);
    send.mockResolvedValueOnce(page([], 1));
    expect(await access!.invoke("listar_contas_autorizadas", {})).toEqual([
      expect.objectContaining({
        accountRef: a.accountRef,
        agentIds: [first],
        actions: ["consultar"],
        expiresAt: new Date(oauth.grant.expiresAt).toISOString(),
      }),
    ]);
    await store.unlinkAccount(personaId, a.accountRef, 1, new Date());
    await expect(
      access!.invoke("listar_agentes_da_conta", { accountRef: a.accountRef }),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("ID excluído pelo OAuth não é novo. ID novo consulta somente sua tentativa", async () => {
    const { a, service, send, consent } = await fixture();
    await consent({ actions: ["consultar", "solicitar"], newAgentIds: "allowed" });
    const access = await service.resolve(oauth);
    const args = { accountRef: a.accountRef, attemptId };
    await expect(
      access!.invoke("solicitar_acesso_agente", { ...args, agentId: second }),
    ).rejects.toThrow();
    await expect(
      access!.invoke("consultar_pedidos_de_acesso", { ...args, agentId: second }),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(
      Response.json({ agentId: unlisted, attemptId, replayed: false, estado: "pending" }),
    );
    await access!.invoke("solicitar_acesso_agente", { ...args, agentId: unlisted });
    expect(JSON.parse(String(send.mock.calls[0]![1]?.body))).toEqual({
      agentId: unlisted,
      attemptId,
      action: "primeiro_pedido_novo_id",
    });
    const item = { agentId: unlisted, requestId, estado: "pending" };
    send.mockResolvedValueOnce(page([item], 1));
    expect(
      await access!.invoke("consultar_pedidos_de_acesso", { ...args, agentId: unlisted }),
    ).toEqual({ items: [item], limit: 1, offset: 0 });
    expect(new Headers(send.mock.calls[1]![1]?.headers).get("X-MCP-Attempt-Id")).toBe(attemptId);
  });
});

it("F07 filtra definição, token, conta e OAuth e revalida a intenção antes da decisão", async () => {
  const { service, a, b, send, consent, catalog, store } = await fixture(true);
  const agentId = first,
    accountRef = a.accountRef;
  send.mockImplementation(async () => page([{ agentId, name: "Teste" }], 1));
  const manual = await service.resolve(identity);
  const list = "listar_acoes_autorizadas",
    prepare = "solicitar_revisao_acao",
    status = "consultar_solicitacao_acao";
  expect(manual?.tools).toContain(prepare);
  const key = actionKey(catalog[0]!);
  const args = { agentId, accountRef, key, attemptId };
  const actor = { personaId, linkId: accountRef, version: 1, clientId: a.grant.hubClientId };
  expect(await manual!.invoke(list, { agentId, accountRef })).toEqual({
    items: [{ agentId, key, label: "Relatório", actionId: "resumo" }],
  });
  await expect(manual!.invoke(prepare, { ...args, key: actionKey(catalog[1]!) })).rejects.toThrow();
  await expect(manual!.invoke(prepare, { ...args, credential: "never" })).rejects.toThrow();
  await expect(manual!.invoke(prepare, { ...args, accountRef: b.accountRef })).rejects.toThrow();
  await expect(manual!.invoke(prepare, { ...args, agentId: second })).rejects.toThrow();
  const request = (await manual!.invoke(prepare, args)) as { id: string };
  expect(await manual!.invoke(prepare, args)).toEqual(request);
  expect(await manual!.invoke(status, args)).toEqual(request);
  await expect(
    service.reviewAction(request.id, { ...actor, linkId: b.accountRef }),
  ).rejects.toThrow();
  expect(await service.reviewAction(request.id, actor)).toMatchObject({ key, oauth: false });
  const reduced = await fixture(true);
  await reduced.consent();
  expect((await reduced.service.resolve(oauth))?.tools).not.toContain(prepare);
  await consent({ actions: ["consultar", "preparar_acao"] });
  const connection = await service.resolve(oauth);
  expect(await connection!.invoke(status, args)).toEqual({ state: "sem_confirmacao" });
  const delegated = (await connection!.invoke(prepare, args)) as { id: string };
  expect(delegated.id).not.toEqual(request.id);
  expect(await service.reviewAction(delegated.id, actor)).toMatchObject({ key, oauth: true });
  await store.revokeConsentsForOriginator("persona_token", identity.tokenId, new Date());
  await expect(service.reviewAction(delegated.id, actor)).rejects.toThrow();
  send.mockResolvedValueOnce(page([], 1));
  await expect(service.reviewAction(request.id, actor)).rejects.toThrow();
  await store.revokeGrantsForOriginator("persona_token", identity.tokenId, new Date());
  await expect(service.reviewAction(request.id, actor)).rejects.toThrow();
});
