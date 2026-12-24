import type { Express, Request } from "express";
import { z } from "zod";
import { actionKey, actionChoice } from "../../application/persona-v2/gestao/action-reviews.js";
import { opaqueAccountRef } from "../../application/persona-v2/gestao/grant-proof.js";
import type { H03GrantActionV1 } from "../../application/persona-v2/gestao/h03-contract.js";
import { PersonaV2Error, type ManagedPersonaToken } from "../../domain/persona-v2/model.js";
import type { GestaoPersonaVinculoStore } from "../../domain/ports/gestao-persona-vinculo.port.js";
import type { registerPersonaAccountRoutes } from "./gestao-persona-accounts.js";

const path = "/api/admin/personas/:personaId/contas/permissoes";
const target = { tokenId: z.uuid(), tokenVersion: z.int().positive() };
const action = z.enum([
  "consultar",
  "solicitar",
  "solicitar_ids_novos",
  "reenviar",
  "preparar_acao",
]);
const remote: Record<Exclude<z.infer<typeof action>, "preparar_acao">, H03GrantActionV1> = {
  consultar: "consultar",
  solicitar: "primeiro_pedido_selecionados",
  solicitar_ids_novos: "primeiro_pedido_novo_id",
  reenviar: "reenviar",
};
const issue = z
  .strictObject({
    ...target,
    attemptId: z.uuid(),
    accountLinkId: z.uuid(),
    accountLinkVersion: z.int().positive(),
    accountRef: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
    agentIds: z.array(z.uuid().toLowerCase()).min(1).max(100),
    actions: z.array(action).min(1).max(5),
    actionKeys: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .min(1)
      .max(100)
      .optional(),
    expiresAt: z.iso.datetime(),
  })
  .refine(
    (b) =>
      new Set(b.actions).size === b.actions.length &&
      new Set(b.agentIds).size === b.agentIds.length &&
      b.actions.includes("consultar") &&
      b.actions.includes("preparar_acao") === !!b.actionKeys &&
      (!b.actionKeys || new Set(b.actionKeys).size === b.actionKeys.length) &&
      (!b.actions.includes("solicitar_ids_novos") || b.actions.includes("solicitar")),
  );
const denied = () => new PersonaV2Error("AUTHORIZATION_DENIED", "Permissão ou conta indisponível.");
const conflict = () =>
  new PersonaV2Error("OPERATION_CONFLICT", "Permissão alterada. Atualize a lista.");
async function live(store: GestaoPersonaVinculoStore, t: ManagedPersonaToken, now: Date) {
  return (await store.grantsForOriginator("persona_token", t.id, t.authorizationVersion)).filter(
    (g) =>
      g.personaId === t.personaId &&
      g.profile === "persona" &&
      g.payload.clientRead &&
      !g.revokedAt &&
      g.expiresAt &&
      g.expiresAt > now,
  );
}

export function registerPersonaPermissions(
  app: Express,
  session: (cookie: string | undefined) => string,
  deps: Parameters<typeof registerPersonaAccountRoutes>[2],
): void {
  async function context(req: Request, tokenId?: string) {
    const personaId = z.uuid().parse(req.params.personaId);
    const sid = session(req.get("cookie"));
    const { owner } = await deps.validateSession(sid);
    async function run<T>(
      action: (
        s: GestaoPersonaVinculoStore,
        tokens: readonly ManagedPersonaToken[],
        now: Date,
      ) => Promise<T>,
    ) {
      return deps.repository.transaction(
        { personaIds: [personaId], tokenIds: tokenId ? [tokenId] : [] },
        async (tx) => {
          const p = await tx.findPersona(personaId);
          if (
            !p?.active ||
            p.ownerId !== owner.id ||
            !tx.gestaoVinculos ||
            !deps.current(sid, owner.id)
          )
            throw denied();
          await tx.setAdministrativeActor(owner.id);
          const now = deps.now();
          const tokens = (await tx.listTokens(personaId)).filter(
            (t) =>
              !t.revokedAt && (!t.expiresAt || t.expiresAt > now) && (!tokenId || t.id === tokenId),
          );
          const result = await action(tx.gestaoVinculos, tokens, now);
          if (!deps.current(sid, owner.id)) throw denied();
          return result;
        },
      );
    }
    return { run, personaId, sid };
  }
  app.get(path, async (req, res) => {
    const { run } = await context(req);
    const tokens = await run(async (store, items, now) =>
      Promise.all(
        items.map(async (t) => ({
          id: t.id,
          name: t.name,
          version: t.authorizationVersion,
          expiresAt: t.expiresAt,
          grants: (await live(store, t, now)).map((g) => ({
            id: g.id,
            accountLinkId: g.accountLinkId,
            agentIds: g.payload.agentIds,
            actions: g.payload.actions,
            expiresAt: g.expiresAt,
          })),
        })),
      ),
    );
    const catalog = await run(async (store) => {
      const links = await store.listAccountLinks(z.uuid().parse(req.params.personaId));
      return links
        .filter((l) => l.status === "active" && !l.unlinkedAt && l.hubOrigin === deps.hubOrigin)
        .flatMap((l) =>
          (deps.actionStore?.actions ?? [])
            .filter((a) => a.clientId === l.hubClientId)
            .map((a) => ({ ...actionChoice(a), accountLinkId: l.id })),
        );
    });
    res.set("Cache-Control", "no-store").json({ tokens, ...(catalog.length ? { catalog } : {}) });
  });
  app.post(path, async (req, res) => {
    const b = issue.parse(req.body);
    const { run, sid, personaId } = await context(req, b.tokenId);
    const expiresAt = new Date(b.expiresAt);
    async function check(
      store: GestaoPersonaVinculoStore,
      [t]: readonly ManagedPersonaToken[],
      now: Date,
    ) {
      if (
        t?.authorizationVersion !== b.tokenVersion ||
        expiresAt <= now ||
        +expiresAt > +now + 30 * 86400000 ||
        (t.expiresAt && expiresAt > t.expiresAt)
      )
        throw denied();
      const link = (await store.listAccountLinks(personaId)).find((l) => l.id === b.accountLinkId);
      if (
        link?.status !== "active" ||
        link.version !== b.accountLinkVersion ||
        link.hubOrigin !== deps.hubOrigin
      )
        throw denied();
      if (
        b.actionKeys?.some(
          (key) =>
            !deps.actionStore?.actions.some(
              (a) =>
                a.clientId === link.hubClientId &&
                b.agentIds.includes(a.agentId) &&
                actionKey(a) === key,
            ),
        )
      )
        throw denied();
      const grants = await live(store, t, now);
      if (
        grants.length >= 10 ||
        grants.some((g) => g.accountLinkId === link.id) ||
        (await store.grant(b.attemptId))
      )
        throw conflict();
      return link.hubClientId;
    }
    const clientId = await run(check);
    const account = await deps.resolve(sid, b.accountRef);
    if (!account.hubAccessToken || account.clientId !== clientId || account.status !== "active")
      throw denied();
    const actions = b.actions.filter((a) => a !== "preparar_acao").map((a) => remote[a]);
    const receipt = await deps.grants.issue(account.hubAccessToken, clientId, {
      attemptId: b.attemptId,
      profile: "client",
      personaId,
      agentIds: b.agentIds,
      actions,
      expiresAt: expiresAt.toISOString(),
      bindingRevision: b.accountLinkVersion,
    });
    try {
      const g = receipt.grant;
      if (
        g.accountRef !== opaqueAccountRef("client", clientId) ||
        !g.expiresAt ||
        Date.parse(g.expiresAt) !== +expiresAt ||
        !actions.every((a) => g.actions.includes(a)) ||
        !b.agentIds.every((id) => g.agentIds.includes(id))
      )
        throw denied();
      const fresh = await deps.resolve(sid, b.accountRef);
      if (
        fresh.clientId !== clientId ||
        fresh.status !== "active" ||
        fresh.hubAccessToken !== account.hubAccessToken
      )
        throw denied();
      await run(async (store, tokens, now) => {
        if ((await check(store, tokens, now)) !== clientId) throw denied();
        const ref = {
          profile: "persona",
          originatorKind: "persona_token",
          originatorId: b.tokenId,
          originatorVersion: b.tokenVersion,
          accountLinkId: b.accountLinkId,
        } as const;
        await store.saveGrant({
          ...ref,
          id: b.attemptId,
          personaId,
          userId: null,
          expiresAt,
          payload: {
            ...ref,
            actions: b.actions,
            ...(b.actionKeys ? { actionKeys: b.actionKeys } : {}),
            agentIds: b.agentIds,
            expiresAt: expiresAt.toISOString(),
            clientRead: {
              hubOrigin: deps.hubOrigin,
              mcpOrigin: deps.mcpOrigin,
              hubClientId: clientId,
              grantId: g.grantId,
              proof: receipt.proof,
              accountRef: g.accountRef,
              accountLinkVersion: b.accountLinkVersion,
            },
          },
        });
      });
    } catch (error) {
      await deps.grants
        .revoke(account.hubAccessToken, "client", receipt.grantId)
        .catch(() => undefined);
      throw error;
    }
    res.status(201).set("Cache-Control", "no-store").json({ id: b.attemptId });
  });
  app.post(path + "/:grantId/revogar", async (req, res) => {
    const b = z.strictObject(target).parse(req.body);
    const id = z.uuid().parse(req.params.grantId);
    const { run, personaId } = await context(req, b.tokenId);
    await run(async (store, [t], now) => {
      if (t?.authorizationVersion !== b.tokenVersion || !store.revokePersonaGrant) throw denied();
      if (!(await live(store, t, now)).some((g) => g.id === id)) throw conflict();
      await store.revokePersonaGrant(personaId, t.id, id, now);
    });
    res.status(204).end();
  });
}
