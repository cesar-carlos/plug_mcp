import { createHash, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { createManagementGrantProof } from "../../../src/application/persona-v2/gestao/grant-proof.js";
import { ownerClientActions } from "../../../src/application/persona-v2/gestao-owner-clients.js";
import { createOwnerOAuth } from "../../../src/composition/compose-gestao-owner-oauth.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { registerGestaoOAuthRoutes } from "../../../src/infrastructure/http/gestao-oauth.js";
import { MemoryGestaoCredentialRepository } from "../../../src/infrastructure/persistence/memory/memory-gestao-user.js";

const origin = "https://mcp.fixture.test";
const clientId = "https://chat.fixture.test/client.json";
const redirectUri = "https://chat.fixture.test/callback";
const verifier = "a".repeat(43);

it("reduz a administração global por OAuth e exige a consulta necessária à revisão", async () => {
  const actions = [
    "consultar_diretorio_global",
    "consultar_auditoria_global",
    "preparar_transferencia_agente",
    "listar_dispositivos_globais",
    "preparar_revogacao_dispositivo",
  ];
  const f = await fixture(actions);
  for (const choice of [
    ["preparar_transferencia_agente"],
    ["consultar_diretorio_global", "preparar_revogacao_dispositivo"],
    ["consultar_auditoria_global", "preparar_decisao_cadastro"],
  ]) {
    await expect(f.consent(choice)).rejects.toMatchObject({ code: "access_denied" });
  }
  const selected = ["listar_dispositivos_globais", "preparar_revogacao_dispositivo"];
  const tokens = await f.issue(selected);
  const identity = await f.oauth.resolve(tokens.access_token);
  const hash = f.crypto.sha256Hex(tokens.access_token);
  expect((await f.oauth.resolveReview(hash, identity.grantId)).selection).toEqual({
    accountLinkIds: [],
    actions: selected,
    agentIds: [f.agentIds[1]],
  });
  await f.oauth.connections(f.actor, identity.grantId);
  await expect(f.oauth.resolveReview(hash, identity.grantId)).rejects.toThrow();
  const readOnly = await fixture(actions, false);
  expect(readOnly.review.selection.actions).toEqual(
    actions.filter((a) => !a.startsWith("preparar_")),
  );
});

async function fixture(
  actions: readonly string[],
  canPrepare = true,
  agentIds: string[] = [randomUUID(), randomUUID()],
) {
  const repository = new MemoryGestaoCredentialRepository();
  const crypto = new NodeCryptoAdapter("b".repeat(64));
  const userId = randomUUID(),
    tokenId = randomUUID(),
    grantId = randomUUID();
  const hubOrigin = "https://hub.fixture.test";
  const expiresAt = new Date(Date.now() + 600_000);
  const actor = { userId, expiresAt };
  const bearer = crypto.randomToken(32);
  await repository.transaction({ userIds: [userId] }, async (tx) => {
    await tx.saveUser({ id: userId, hubUserId: userId, hubOrigin });
    await tx.issueToken({
      id: tokenId,
      userId,
      expiresAt,
      name: "Gestão",
      tokenHash: crypto.sha256Hex(bearer),
    });
    const base = {
      profile: "gestao",
      originatorKind: "gestao_token",
      originatorId: tokenId,
      originatorVersion: 1,
    } as const;
    await tx.vinculos.saveGrant({
      ...base,
      id: grantId,
      userId,
      expiresAt,
      personaId: null,
      accountLinkId: null,
      payload: {
        ...base,
        actions,
        agentIds,
        expiresAt: expiresAt.toISOString(),
        ownerRead: {
          hubOrigin,
          mcpOrigin: origin,
          hubUserId: userId,
          grantId,
          proof: createManagementGrantProof(),
        },
      },
    });
  });
  const verifyOwner = vi.fn(async () => undefined);
  const clients = { [clientId]: [redirectUri] };
  const oauth = createOwnerOAuth({
    repository,
    crypto,
    ownerReads: { canPrepare, canPrepareClients: canPrepare, verifyOwner },
    clients,
    hubOrigin,
    publicBaseUrl: origin,
    now: () => new Date(),
    client: { validate: async () => undefined },
  });
  const target = { client_id: clientId, resource: oauth.policy.resource };
  const start = await oauth.begin({
    ...target,
    response_type: "code",
    scope: "se7e:gestao",
    redirect_uri: redirectUri,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const review = await oauth.authenticate(start.id, start.nonce, start.csrf, bearer);
  const consent = (selected: readonly string[], ids = agentIds.slice(1)) =>
    oauth.consent(start.id, start.nonce, review.csrf, {
      actions: selected,
      accountLinkIds: [],
      agentIds: ids,
    });
  const issue = async (selected: readonly string[], ids?: string[]) => {
    const callback = new URL(await consent(selected, ids));
    return oauth.token({
      ...target,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code: callback.searchParams.get("code")!,
      code_verifier: verifier,
    });
  };
  return {
    oauth,
    clients,
    actor,
    review,
    consent,
    issue,
    agentIds,
    tokenId,
    verifyOwner,
    crypto,
    target,
  };
}

it("autoriza o gestor sem agente e mantém o consentimento restrito aos cadastros na renovação", async () => {
  const actions = ["listar_meus_clientes", "consultar_meu_cliente", "preparar_manutencao_cliente"];
  const f = await fixture(actions, true, []);
  await expect(f.consent([], [])).rejects.toMatchObject({ code: "access_denied" });
  const tokens = await f.issue(actions);
  const renewed = await f.oauth.token({
    ...f.target,
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
  });
  expect((await f.oauth.resolve(renewed.access_token)).selection).toEqual({
    actions,
    agentIds: [],
    accountLinkIds: [],
  });
});

it("aceita reduzir um token misto a cadastro sem agente, preservando a exigência nas demais ações", async () => {
  const f = await fixture([...ownerClientActions, "listar_meus_agentes"]);
  for (const actions of [
    ["listar_meus_agentes"],
    ["listar_meus_clientes", "listar_clientes_do_agente"],
    ["listar_clientes_do_agente", "preparar_revogacao_acesso"],
  ]) {
    await expect(f.consent(actions, [])).rejects.toMatchObject({ code: "access_denied" });
  }
  const tokens = await f.issue(["listar_meus_clientes"], []);
  expect((await f.oauth.resolve(tokens.access_token)).selection.agentIds).toEqual([]);
});

it("reduz ações dos clientes por OAuth e exige a leitura correspondente para preparar cada mudança", async () => {
  const f = await fixture(ownerClientActions);
  expect(f.review.selection.actions).toEqual(ownerClientActions);
  const selected = ["consultar_meu_cliente", "preparar_manutencao_cliente"];
  for (const actions of [
    ["preparar_manutencao_cliente"],
    ["listar_meus_clientes", "preparar_revogacao_acesso"],
    ["consultar_catalogo_global"],
  ]) {
    await expect(f.consent(actions)).rejects.toMatchObject({ code: "access_denied" });
  }
  await expect(f.consent(selected, [randomUUID()])).rejects.toMatchObject({
    code: "access_denied",
  });
  const tokens = await f.issue(selected);
  const identity = await f.oauth.resolve(tokens.access_token);
  expect(identity.selection).toEqual({
    actions: selected,
    agentIds: [f.agentIds[1]],
    accountLinkIds: [],
  });
  expect(f.verifyOwner).toHaveBeenLastCalledWith(f.tokenId, 1, f.actor.userId, identity.selection);
  const hash = f.crypto.sha256Hex(tokens.access_token);
  await expect(f.oauth.resolveReview(hash, identity.grantId)).resolves.toMatchObject({
    selection: identity.selection,
  });
  await f.oauth.connections(f.actor, identity.grantId);
  await expect(f.oauth.resolveReview(hash, identity.grantId)).rejects.toThrow();
});

it("oculta preparações desligadas e mantém as consultas de clientes", async () => {
  const f = await fixture(ownerClientActions, false);
  expect(f.review.selection.actions).toEqual([
    "listar_meus_clientes",
    "consultar_meu_cliente",
    "listar_clientes_do_agente",
  ]);
  await expect(
    f.consent(["listar_clientes_do_agente", "preparar_revogacao_acesso"]),
  ).rejects.toMatchObject({ code: "access_denied" });
});

it("mantém a redução global da renovação e permite encerrar conexão cujo retorno saiu da configuração", async () => {
  const f = await fixture([
    "consultar_catalogo_global",
    "consultar_metricas_do_hub",
    "preparar_status_usuario",
  ]);
  await expect(f.consent(["consultar_meu_cliente"])).rejects.toMatchObject({
    code: "access_denied",
  });
  await expect(f.consent(["consultar_metricas_do_hub"], [])).rejects.toMatchObject({
    code: "access_denied",
  });
  const selected = ["consultar_catalogo_global"];
  const tokens = await f.issue(selected);
  const renewed = await f.oauth.token({
    ...f.target,
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
  });
  const live = await f.oauth.resolve(renewed.access_token);
  expect(live.selection.actions).toEqual(selected);
  expect(live.selection.agentIds).toEqual([f.agentIds[1]]);
  expect(await f.oauth.connections(f.actor)).toMatchObject([{ applicationAvailable: true }]);
  f.clients[clientId] = [redirectUri + "-novo"];
  await expect(f.oauth.resolve(renewed.access_token)).rejects.toMatchObject({
    authorizationReason: "oauth_client_unavailable",
  });
  expect(await f.oauth.connections(f.actor)).toMatchObject([{ applicationAvailable: false }]);
  await f.oauth.connections(f.actor, live.grantId);
  f.clients[clientId] = [redirectUri];
  await expect(f.oauth.resolve(renewed.access_token)).rejects.toMatchObject({
    authorizationReason: "grant_revoked",
  });
});

it.each([
  {
    actions: ownerClientActions,
    description: "todos os seus clientes",
    preparation: "preparar_revogacao_acesso",
  },
  {
    actions: ["consultar_meu_cliente", "preparar_manutencao_cliente"],
    description: "dispensa a seleção de agentes",
    preparation: "preparar_manutencao_cliente",
  },
  {
    actions: ["consultar_catalogo_global", "preparar_status_usuario"],
    description: "toda a instância",
    preparation: "preparar_status_usuario",
  },
])(
  "isola preparações do seletor coletivo e explica o alcance de $preparation",
  async ({ actions, description, preparation }) => {
    const f = await fixture(actions);
    const app = express();
    vi.spyOn(f.oauth, "authenticate").mockResolvedValue(f.review);
    registerGestaoOAuthRoutes(app, f.oauth);
    const page = await request(app)
      .post("/oauth/gestao/authenticate")
      .set({ Host: new URL(origin).host, Origin: origin })
      .type("form")
      .send({ transaction: "fixture", csrf: "fixture", token: "sensitive-fixture" })
      .expect(200);
    expect(page.text).toContain(description);
    expect(page.text).not.toContain("sensitive-fixture");
    expect(page.text).not.toMatch(/<input[^>]+\schecked\b/u);
    if (preparation === "preparar_manutencao_cliente")
      expect(page.text).not.toContain('name="agentIds"');
    const form = page.text.split("<legend>Revisão opcional</legend>");
    expect(form[0]).not.toContain(preparation);
    expect(form[1]).toContain('name="actions" value="' + preparation + '"');
  },
);
