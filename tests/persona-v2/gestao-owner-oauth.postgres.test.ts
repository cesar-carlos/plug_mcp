import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { expect, it } from "vitest";
import { GestaoFailure } from "../../src/domain/persona-v2/gestao/erros.js";
import { createOwnerOAuth } from "../../src/composition/compose-gestao-owner-oauth.js";
import { ownerClientActions } from "../../src/application/persona-v2/gestao-owner-clients.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import {
  OwnerReadTokens,
  type OwnerReadHub,
} from "../../src/application/persona-v2/gestao-owner-read-tokens.js";
import {
  createManagementGrantProof,
  opaqueAccountRef,
} from "../../src/application/persona-v2/gestao/grant-proof.js";
import { NodeCryptoAdapter } from "../../src/infrastructure/crypto/node-crypto.adapter.js";
import { PostgresGestaoUserRepository } from "../../src/infrastructure/persistence/persona-v2/gestao-user.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";

it("preserva escopo OAuth do proprietário no PostgreSQL após reinício e isola conexões, replay e redução", async () => {
  const base = new URL(personaV2TestDatabaseUrl());
  const name = "gestao_oauth_" + randomUUID().replaceAll("-", "") + "_test";
  const url = new URL("/" + name, base).href;
  const admin = new pg.Client({ connectionString: new URL("/postgres", base).href });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const db = new pg.Pool({ connectionString: url });
  try {
    await applyPersonaMigrations(url);
    const actor = { userId: randomUUID(), expiresAt: new Date(Date.now() + 1800000) };
    const agents = [randomUUID(), randomUUID()];
    const grantId = randomUUID();
    const prepare = "preparar_decisao_de_acesso";
    const inbox = "listar_solicitacoes_recebidas";
    const allActions = ["listar_meus_agentes", inbox, prepare, ...ownerClientActions];
    const managedId = randomUUID();
    const reviewInput = { requestId: randomUUID(), expectedRevision: 4 };
    const roundId = randomUUID();
    let targetAgent = agents[1]!;
    let onReview: () => Promise<void> = async () => undefined;
    let active = true;
    let latestScope: readonly string[] = [];
    const hub: OwnerReadHub = {
      issue: async () => ({
        grantId,
        proof: createManagementGrantProof(),
        grant: {
          grantId,
          accountRef: opaqueAccountRef("user", actor.userId),
          agentIds: agents,
          actions: ["consultar", "preparar_decisao", "consultar_clientes", "consultar_vinculos"],
          clientId: null,
          revision: 1,
          newIds: false,
          expiresAt: actor.expiresAt.toISOString(),
        },
      }),
      revoke: async () => undefined,
      ownerClients: async (ctx, query) => {
        if (query.kind === "clients" || query.kind === "client") {
          latestScope = ctx.grant.agentIds;
          expect(latestScope).toEqual([]);
          expect(ctx.grant.actions).toEqual(["consultar", "consultar_clientes"]);
          return {
            offset: 0,
            limit: 1,
            items: [{ clientId: managedId, status: "active", version: "1.420" }],
          };
        }
        expect(ctx.grant.agentIds).toEqual([agents[1]]);
        expect(ctx.grant.actions).toEqual(["consultar", "consultar_vinculos"]);
        expect(query).toMatchObject({ kind: "link", clientId: managedId, agentId: agents[1] });
        return {
          offset: 0,
          limit: 1,
          items: [
            {
              clientId: managedId,
              agentId: agents[1],
              status: "active",
              version: "2026-01-01T00:00:00.000Z",
            },
          ],
        };
      },
      agents: async (ctx) => {
        latestScope = ctx.grant.agentIds;
        if (!active)
          throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Concessão indisponível.");
        return ctx.grant.agentIds.map((agentId) => ({ agentId, name: "Exemplo" }));
      },
      review: async (ctx) => {
        expect(ctx.grant.agentIds).toEqual([agents[1]]);
        expect(ctx.grant.actions).toEqual(["consultar", "preparar_decisao"]);
        await onReview();
        return {
          agentId: targetAgent,
          requestId: reviewInput.requestId,
          revision: reviewInput.expectedRevision,
          roundId,
          estado: "pending",
          reviewAllowed: true,
        };
      },
      requests: async (ctx) => {
        latestScope = ctx.grant.agentIds;
        if (!active)
          throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Concessão indisponível.");
        return [];
      },
    };
    const clientId = "https://fixture.invalid/owner.json";
    const redirectUri = "https://fixture.invalid/redirect";
    const publicBaseUrl = "https://mcp.fixture.test";
    const hubOrigin = "https://hub.fixture.test";
    const clients = { [clientId]: [redirectUri] };
    const connect = (enabled = true, offsetMs = 0) => {
      const crypto = new NodeCryptoAdapter("d".repeat(64), "initial");
      const repository = new PostgresGestaoUserRepository(db, crypto);
      const now = () => new Date(Date.now() + offsetMs);
      const ownerReads = new OwnerReadTokens(
        repository,
        crypto,
        hub,
        hubOrigin,
        publicBaseUrl,
        now,
        enabled,
      );
      const oauth = createOwnerOAuth({
        repository,
        crypto,
        ownerReads,
        clients,
        hubOrigin,
        publicBaseUrl,
        now,
        client: { validate: async () => undefined },
      });
      return { ownerReads, oauth };
    };
    const { ownerReads, oauth } = connect();
    const { tokenId, bearer } = await ownerReads.issue(actor, "fixture", {
      attemptId: randomUUID(),
      name: "Gestão",
      actions: allActions,
      agentIds: agents,
      expiresAt: actor.expiresAt.toISOString(),
    });
    const verifier = "a".repeat(43);
    const request = { client_id: clientId, resource: oauth.policy.resource };
    const selection = {
      actions: ["listar_meus_agentes"],
      agentIds: [agents[1]!],
      accountLinkIds: [],
    };
    const flow = async (
      actions = selection.actions,
      secret = bearer,
      agentIds = selection.agentIds,
    ) => {
      const start = await oauth.begin({
        ...request,
        response_type: "code",
        scope: "se7e:gestao",
        redirect_uri: redirectUri,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      });
      const review = await oauth.authenticate(start.id, start.nonce, start.csrf, secret);
      const consent = (value: typeof selection) =>
        oauth.consent(start.id, start.nonce, review.csrf, value);
      expect(review.clientId).toEqual(clientId);
      expect(review.selection.actions).toContain(prepare);
      active = false;
      await expect(consent(selection)).rejects.toMatchObject({ code: "invalid_grant" });
      active = true;
      await expect(consent({ ...selection, agentIds: [randomUUID()] })).rejects.toMatchObject({
        code: "access_denied",
      });
      await expect(consent({ ...selection, agentIds: [] })).rejects.toMatchObject({
        code: "access_denied",
      });
      await expect(
        consent({ ...selection, actions: ["preparar_decisao_de_acesso"] }),
      ).rejects.toMatchObject({ code: "access_denied" });
      const callback = new URL(await consent({ ...selection, actions, agentIds }));
      expect(latestScope).toEqual(agentIds);
      return oauth.token({
        ...request,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code_verifier: verifier,
        code: callback.searchParams.get("code")!,
      });
    };
    const first = await flow();
    const second = await flow();
    const restart = connect();
    const call = { name: "listar_meus_agentes" };
    const read = (access: string) => restart.ownerReads.authorize(access, call, restart.oauth);
    expect((await read(first.access_token)).result).toMatchObject({
      items: [{ agentId: agents[1] }],
    });
    await expect(
      restart.ownerReads.authorize(
        first.access_token,
        { name: "listar_solicitacoes_recebidas" },
        restart.oauth,
      ),
    ).rejects.toThrow();
    await expect(restart.ownerReads.authorize(first.access_token, call)).rejects.toThrow();
    await expect(read(bearer)).rejects.toThrow();
    expect(await restart.ownerReads.list(actor)).toHaveLength(1);
    expect(await restart.oauth.connections(actor)).toHaveLength(2);
    const connectionId = (await restart.oauth.resolve(first.access_token)).grantId;
    await expect(
      oauth.connections({ ...actor, userId: randomUUID() }, connectionId),
    ).rejects.toThrow();
    await expect(oauth.connections(actor, grantId)).rejects.toThrow();
    await oauth.connections(actor, connectionId);
    await expect(read(first.access_token)).rejects.toThrow();
    await expect(read(second.access_token)).resolves.toBeDefined();
    const refresh = () =>
      oauth.token({ ...request, grant_type: "refresh_token", refresh_token: second.refresh_token });
    active = false;
    await expect(refresh()).rejects.toMatchObject({ code: "invalid_grant" });
    active = true;
    const renewed = await refresh();
    expect(latestScope).toEqual(selection.agentIds);
    await expect(refresh()).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(read(renewed.access_token)).rejects.toThrow();
    const third = await flow();
    const clientsOnly = await flow(
      ["consultar_meu_cliente", "preparar_manutencao_cliente"],
      bearer,
      [],
    );
    const onlyClient = await restart.ownerReads.authorize(
      clientsOnly.access_token,
      {
        name: "preparar_manutencao_cliente",
        arguments: { clientId: managedId, action: "blocked" },
      },
      restart.oauth,
    );
    if (!onlyClient.result || !("review" in onlyClient.result))
      throw Error("revisão de cadastro ausente");
    await expect(
      ownerReads.verifyClientReview(actor.userId, onlyClient.result.review, oauth),
    ).resolves.toMatchObject({
      change: { clientId: managedId, action: "blocked" },
      expectedVersion: "1.420",
    });
    await expect(read(clientsOnly.access_token)).rejects.toThrow();
    const linkAccess = await flow(["listar_clientes_do_agente", "preparar_revogacao_acesso"]);
    const linkChange = {
      name: "preparar_revogacao_acesso",
      arguments: { clientId: managedId, agentId: agents[1] },
    };
    const useLink = (agentId: string) =>
      restart.ownerReads.authorize(
        linkAccess.access_token,
        { ...linkChange, arguments: { ...linkChange.arguments, agentId } },
        restart.oauth,
      );
    await expect(useLink(agents[0]!)).rejects.toThrow();
    await expect(
      restart.ownerReads.authorize(
        linkAccess.access_token,
        { name: "consultar_meu_cliente", arguments: { clientId: managedId } },
        restart.oauth,
      ),
    ).rejects.toThrow();
    const proposal = (await useLink(agents[1]!)).result;
    if (!proposal || !("review" in proposal)) throw Error("revisão ausente");
    const verifyLink = () => ownerReads.verifyClientReview(actor.userId, proposal.review, oauth);
    await expect(verifyLink()).resolves.toMatchObject({
      change: { ...linkChange.arguments, action: "revoke" },
    });
    await oauth.connections(actor, (await oauth.resolve(linkAccess.access_token)).grantId);
    await expect(verifyLink()).rejects.toThrow();
    const delegated = await flow([inbox, prepare]);
    const tool = { name: prepare, arguments: reviewInput };
    const invoke = (token: string) => restart.ownerReads.authorize(token, tool, restart.oauth);
    await expect(invoke(third.access_token)).rejects.toThrow();
    targetAgent = agents[0]!;
    await expect(invoke(delegated.access_token)).rejects.toThrow();
    targetAgent = agents[1]!;
    const { result } = await invoke(delegated.access_token);
    if (!result || !("url" in result)) throw Error("link ausente");
    expect(result.url).not.toContain(delegated.access_token);
    const ticket = new URLSearchParams(new URL(result.url).hash.split("?")[1]).get("review")!;
    const verify = (instance: ReturnType<typeof connect>) =>
      instance.ownerReads.verifyReview(actor.userId, ticket, reviewInput, instance.oauth);
    await expect(ownerReads.verifyReview(actor.userId, ticket, reviewInput)).rejects.toThrow();
    await expect(verify(connect(false))).rejects.toThrow();
    await verify(connect());
    const connection = await oauth.resolve(delegated.access_token);
    expect(result.expiresAt).toBe(connection.accessExpiresAt.toISOString());
    await expect(verify(connect(true, 910000))).rejects.toThrow();
    expect(
      (await oauth.connections(actor)).find((c) => c.connectionId === connection.grantId)?.actions,
    ).toEqual([inbox, prepare]);
    onReview = async () => {
      await oauth.connections(actor, connection.grantId);
    };
    await expect(verify(connect())).rejects.toThrow();
    onReview = async () => undefined;
    await expect(verify(connect())).rejects.toThrow();
    await expect(read(third.access_token)).resolves.toBeDefined();
    const human = { ...actor, assertCurrent: () => undefined };
    await expect(
      ownerReads.rotate({ ...human, userId: randomUUID() }, tokenId, 1),
    ).rejects.toThrow();
    let checks = 0;
    await expect(
      ownerReads.rotate(
        {
          ...actor,
          assertCurrent: () => {
            if (++checks === 3) throw new Error("sessão encerrada antes do commit");
          },
        },
        tokenId,
        1,
      ),
    ).rejects.toThrow("sessão encerrada antes do commit");
    await expect(ownerReads.authorize(bearer)).resolves.toBeDefined();
    await expect(read(third.access_token)).resolves.toBeDefined();
    const results = await Promise.allSettled([
      ownerReads.rotate(human, tokenId, 1),
      restart.ownerReads.rotate(human, tokenId, 1),
    ]);
    const winners = results.filter((result) => result.status === "fulfilled");
    expect(winners).toHaveLength(1);
    const rotated = winners[0]!.value;
    expect(rotated.bearer).not.toBe(bearer);
    await expect(ownerReads.rotate(human, tokenId, 1)).rejects.toThrow();
    await expect(ownerReads.authorize(bearer)).rejects.toThrow();
    await expect(read(third.access_token)).rejects.toThrow();
    await expect(
      oauth.token({ ...request, grant_type: "refresh_token", refresh_token: third.refresh_token }),
    ).rejects.toThrow();
    expect(await oauth.connections(actor)).toEqual([]);
    expect(await ownerReads.list(actor)).toMatchObject([
      {
        tokenId,
        authorizationVersion: 2,
        expiresAt: actor.expiresAt.toISOString(),
        agentIds: agents,
        actions: allActions,
      },
    ]);
    expect((await ownerReads.authorize(rotated.bearer, call)).result).toMatchObject({
      items: agents.map((agentId) => ({ agentId })),
    });
    const nextConnection = await flow(selection.actions, rotated.bearer);
    await expect(read(nextConnection.access_token)).resolves.toBeDefined();
    await ownerReads.reduce(actor, tokenId, {
      expectedVersion: 2,
      actions: selection.actions,
      agentIds: [agents[0]],
    });
    await expect(read(nextConnection.access_token)).rejects.toThrow();
    expect(await oauth.connections(actor)).toEqual([]);
    expect((await ownerReads.authorize(rotated.bearer, call)).result).toMatchObject({
      items: [{ agentId: agents[0] }],
    });
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
  }
});
