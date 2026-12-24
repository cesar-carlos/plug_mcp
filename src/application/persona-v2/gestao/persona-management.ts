import type {
  GestaoApprovedAccessLookup,
  GestaoSourceSetupBinding,
} from "./source-setup-binding.js";
import type { GestaoPersonaVinculoStore } from "../../../domain/ports/gestao-persona-vinculo.port.js";
import { encodeGestaoActions } from "../../../domain/persona-v2/gestao-persistence.js";
import {
  assertConsumer,
  assertAdministrativePermission,
} from "../../../domain/persona-v2/authorization.js";
import type {
  GestaoAccountLink,
  GestaoTokenGrant,
} from "../../../domain/persona-v2/gestao-persistence.js";
import { GestaoFailure } from "../../../domain/persona-v2/gestao/erros.js";
import { PersonaV2Error, type ConsumerIdentity } from "../../../domain/persona-v2/model.js";
import type {
  PersonaRepositoryPort,
  PersonaTransaction,
} from "../../../domain/ports/persona-v2.port.js";
import { opaqueAccountRef, assertOpaqueManagementGrantProof } from "./grant-proof.js";
import type { H03GrantActionV1, H03VinculoGrantV1, H03AccessPedido } from "./h03-contract.js";
import {
  ACTION_REQUEST_TOOLS,
  actionCatalogSchema,
  actionRequestSchema,
  consultarComTentativaSchema,
  listarAgentesDaContaSchema,
  listarContasAutorizadasSchema,
  reenviarComTentativaSchema,
  solicitarComTentativaSchema,
  type GestaoPersonaToolName,
} from "./persona-tool-schemas.js";

import {
  actionChoice,
  actionKey,
  type PersonaActionReviews,
  type ActionReview,
  type ActionReviewActor,
  type VerifiedReview,
} from "./action-reviews.js";

export interface PersonaManagementOfferItem {
  readonly actionLabels?: readonly string[];
  readonly grantId: string;
  readonly accountLinkId: string;
  readonly accountLinkVersion: number;
  readonly hubClientId: string;
  readonly agentIds: readonly string[];
  readonly actions: readonly string[];
  readonly expiresAt: string;
}

export const PERSONA_MANAGEMENT_GUIDANCE =
  "Quando listar_contas_autorizadas estiver disponível, escolha a conta por accountRef e pergunte ao usuário em caso de ambiguidade. Para solicitar ou reenviar acesso, confirme a intenção, use um único agente e um attemptId UUID por tentativa. Nunca repita após falha, lost_response ou pendência. Consulte o estado e solicite revisão humana quando inconclusivo. O pedido não aprova acesso nem vincula uma base. Para consultar apenas o estado da solicitação de ID novo, use agentId e attemptId originais sem paginação. Em ações da instalação, liste somente as autorizadas, confirme a intenção e entregue a referência para revisão pelo Client em Minhas contas. Nunca peça a credencial ou repita a solicitação. O recibo local não confirma o desfecho do processo.";

export interface PersonaManagementAccess {
  readonly isolated?: boolean;
  readonly tools: readonly GestaoPersonaToolName[];
  invoke(name: string, args: Record<string, unknown>): Promise<unknown>;
}

interface Context {
  readonly personaId: string;
  readonly proof: string;
  readonly grant: H03VinculoGrantV1;
}

interface ManagementHub {
  approvedRequest?(
    ctx: Context,
    agentId: string,
    requestId: string,
  ): Promise<H03AccessPedido & { approvedActive: true }>;
  agents(
    ctx: Context,
    offset: number,
    limit: number,
  ): Promise<readonly { agentId: string; name: string }[]>;
  requests(
    ctx: Context,
    offset: number,
    limit: number,
  ): Promise<readonly { agentId: string; requestId: string; estado: string; revision?: number }[]>;
  ownFirstRequest(
    ctx: Context,
    agentId: string,
    attemptId: string,
  ): Promise<{ agentId: string; requestId: string; estado: string }>;
  submitRequest(
    ctx: Context,
    command: { attemptId: string; agentId: string } & (
      | { action: "primeiro_pedido_selecionados" | "primeiro_pedido_novo_id" }
      | { action: "reenviar"; requestId: string; expectedRevision: number }
    ),
  ): Promise<{ attemptId: string; agentId: string; estado: string; replayed: boolean }>;
}

interface Binding {
  readonly actionKeys: readonly string[];
  readonly originAgentIds: readonly string[];
  readonly localId: string;
  readonly accountRef: string;
  readonly actions: readonly string[];
  readonly context: Context;
}

const denied = () =>
  new PersonaV2Error("AUTHORIZATION_DENIED", "Concessão de gestão indisponível.");

/** Real H03 only. An account link, an M05 preview or an OAuth identity alone grants nothing. */
export class PersonaManagement {
  constructor(
    private readonly repository: Pick<PersonaRepositoryPort, "transaction">,
    private readonly hub: ManagementHub,
    private readonly hubOrigin: string,
    private readonly mcpOrigin: string,
    private readonly now: () => Date,
    private readonly reviews?: PersonaActionReviews,
  ) {}

  private bind(
    identity: ConsumerIdentity,
    row: GestaoTokenGrant,
    link: GestaoAccountLink | undefined,
  ): Binding {
    const p = row.payload;
    const h = p.clientRead;
    const actions = p.actions;
    if (
      !h ||
      p.ownerRead ||
      link?.status !== "active" ||
      link.unlinkedAt !== null ||
      link.personaId !== identity.personaId ||
      link.version !== h.accountLinkVersion ||
      link.hubOrigin !== this.hubOrigin ||
      h.hubOrigin !== this.hubOrigin ||
      h.mcpOrigin !== this.mcpOrigin ||
      link.hubClientId !== h.hubClientId ||
      h.accountRef !== opaqueAccountRef("client", h.hubClientId) ||
      !assertOpaqueManagementGrantProof(h.proof) ||
      row.profile !== "persona" ||
      p.profile !== "persona" ||
      row.personaId !== identity.personaId ||
      row.userId !== null ||
      row.originatorKind !== "persona_token" ||
      p.originatorKind !== "persona_token" ||
      row.originatorId !== identity.tokenId ||
      p.originatorId !== identity.tokenId ||
      row.originatorVersion !== identity.tokenVersion ||
      p.originatorVersion !== identity.tokenVersion ||
      row.accountLinkId !== link.id ||
      p.accountLinkId !== link.id ||
      !row.expiresAt ||
      p.expiresAt !== row.expiresAt.toISOString() ||
      !actions.includes("consultar") ||
      actions.some(
        (a) =>
          !["consultar", "solicitar", "solicitar_ids_novos", "reenviar", "preparar_acao"].includes(
            a,
          ),
      ) ||
      (actions.includes("solicitar_ids_novos") && !actions.includes("solicitar")) ||
      p.agentIds.length === 0 ||
      p.agentIds.length > 100 ||
      new Set(p.agentIds).size !== p.agentIds.length
    )
      throw denied();
    const remote: H03GrantActionV1[] = ["consultar"];
    if (actions.includes("solicitar")) remote.push("primeiro_pedido_selecionados");
    if (actions.includes("solicitar_ids_novos")) remote.push("primeiro_pedido_novo_id");
    if (actions.includes("reenviar")) remote.push("reenviar");
    return {
      actionKeys: p.actionKeys ?? [],
      localId: row.id,
      originAgentIds: p.agentIds,
      accountRef: link.id,
      actions,
      context: {
        personaId: identity.personaId,
        proof: h.proof,
        grant: {
          grantId: h.grantId,
          accountRef: h.accountRef,
          clientId: h.hubClientId,
          revision: link.version,
          agentIds: p.agentIds,
          actions: remote,
          newIds: remote.includes("primeiro_pedido_novo_id"),
          expiresAt: p.expiresAt,
        },
      },
    };
  }

  private async bindings(
    identity: ConsumerIdentity,
    store: GestaoPersonaVinculoStore,
  ): Promise<Binding[]> {
    const rows = await store.grantsForOriginator(
      "persona_token",
      identity.tokenId,
      identity.tokenVersion,
    );
    const links = await store.listAccountLinks(identity.personaId);
    const now = this.now();
    const list = rows
      .filter((r) => r.payload.clientRead && !r.revokedAt && r.expiresAt && r.expiresAt > now)
      .map((r) =>
        this.bind(
          identity,
          r,
          links.find((l) => l.id === r.accountLinkId),
        ),
      );
    if (
      list.length > 10 ||
      new Set(list.map((b) => b.accountRef)).size !== list.length ||
      new Set(list.map((b) => b.context.grant.grantId)).size !== list.length ||
      new Set(list.map((b) => b.context.grant.clientId)).size !== list.length
    )
      throw denied();
    return list;
  }

  /** Local projection for consent. The caller owns the current persona/token transaction. */
  async offer(
    identity: ConsumerIdentity,
    store: GestaoPersonaVinculoStore,
  ): Promise<readonly PersonaManagementOfferItem[]> {
    if (identity.grant) throw denied();
    return (await this.bindings(identity, store)).map((b) => {
      const { revision, clientId, agentIds, expiresAt } = b.context.grant;
      if (!clientId || !expiresAt) throw denied();
      return {
        grantId: b.localId,
        accountLinkId: b.accountRef,
        accountLinkVersion: revision,
        hubClientId: clientId,
        agentIds,
        actions: this.choices(b).length
          ? b.actions
          : b.actions.filter((a) => a !== "preparar_acao"),
        actionLabels: this.choices(b).map((a) => a.label + " · " + a.agentId + " · " + a.actionId),
        expiresAt,
      };
    });
  }

  private snapshot(identity: ConsumerIdentity): Promise<Binding[]> {
    return this.repository.transaction(
      { personaIds: [identity.personaId], tokenIds: [identity.tokenId] },
      (tx) => this.snapshotIn(identity, tx),
    );
  }

  private async snapshotIn(
    identity: ConsumerIdentity,
    tx: PersonaTransaction,
    ownerOnly = false,
  ): Promise<Binding[]> {
    const state = await tx.authorization(identity);
    const store = tx.gestaoVinculos;
    if (!state || !store) throw denied();
    assertConsumer(identity, state, this.now());
    const owner = ownerOnly ? await tx.findOwnerById?.(state.persona.ownerId) : undefined;
    const list = (await this.bindings(identity, store)).filter(
      (b) =>
        !ownerOnly ||
        (owner?.id === state.persona.ownerId &&
          owner.hubOrigin === this.hubOrigin &&
          b.context.grant.clientId === owner.hubClientId),
    );
    const ref = identity.grant;
    const consent = ref ? await store.consent(ref.id) : null;
    const now = this.now();
    assertConsumer(identity, state, now);
    if (ownerOnly) assertAdministrativePermission(identity, state, "gerenciar_fontes", now);
    if (!ref) return list;
    if (
      !state.grant ||
      consent?.id !== ref.id ||
      consent.profile !== "persona" ||
      consent.originatorKind !== "persona_token" ||
      consent.originatorId !== identity.tokenId ||
      consent.originatorVersion !== identity.tokenVersion ||
      consent.revokedAt ||
      !consent.expiresAt ||
      consent.expiresAt <= now ||
      !ref.expiresAt
    )
      return [];
    const ceiling = Math.min(+state.grant.expiresAt, +consent.expiresAt, ref.expiresAt);
    const entries = consent.selection.entries;
    if (new Set(entries.map((e) => e.accountLinkId)).size !== entries.length) throw denied();
    return list.flatMap((b) => {
      const entry = entries.find(
        (e) => e.grantId === b.localId && e.accountLinkId === b.accountRef,
      );
      const { grant } = b.context;
      if (
        !entry ||
        !grant.expiresAt ||
        entry.accountLinkVersion !== grant.revision ||
        !entry.expiresAt ||
        !entry.actions.includes("consultar") ||
        !entry.agentIds.length ||
        entry.agentIds.some((id) => !grant.agentIds.includes(id))
      )
        return [];
      const end = Math.min(ceiling, Date.parse(grant.expiresAt), Date.parse(entry.expiresAt));
      if (!Number.isFinite(end) || end <= now.getTime()) return [];
      const actions = encodeGestaoActions(entry.actions, entry.newAgentIds);
      if (
        actions.some((a) => !b.actions.includes(a)) ||
        (entry.newAgentIds === "allowed" && !entry.actions.includes("solicitar"))
      )
        return [];
      const remote = grant.actions.filter(
        (a) =>
          a === "consultar" ||
          (a === "reenviar" && actions.includes("reenviar")) ||
          (a === "primeiro_pedido_selecionados" && actions.includes("solicitar")) ||
          (a === "primeiro_pedido_novo_id" && entry.newAgentIds === "allowed"),
      );
      return [
        {
          ...b,
          actions,
          context: {
            ...b.context,
            grant: {
              ...grant,
              expiresAt: new Date(end).toISOString(),
              agentIds: entry.agentIds,
              actions: remote,
              newIds: entry.newAgentIds === "allowed",
            },
          },
        },
      ];
    });
  }

  private async sourceBinding(
    identity: ConsumerIdentity,
    tx: PersonaTransaction,
    accountRef: string,
    agentId: string,
  ) {
    const bindings = await this.snapshotIn(identity, tx, true);
    const found = bindings.find(
      (b) => b.accountRef === accountRef && b.context.grant.agentIds.includes(agentId),
    );
    if (!found) throw denied();
    return found;
  }

  async assertApprovedFor(
    identity: ConsumerIdentity,
    bound: GestaoSourceSetupBinding,
    tx: PersonaTransaction,
  ): Promise<void> {
    const binding = await this.sourceBinding(identity, tx, bound.accountRef, bound.agentId);
    if (
      !bound.roundId ||
      !bound.localGrantId ||
      bound.localGrantId !== binding.localId ||
      bound.clientId !== binding.context.grant.clientId
    )
      throw denied();
  }

  async readApprovedFor(
    identity: ConsumerIdentity,
    input: Parameters<GestaoApprovedAccessLookup["readApproved"]>[0],
  ): ReturnType<GestaoApprovedAccessLookup["readApproved"]> {
    const { accountRef, agentId, requestId } = input;
    if (!accountRef || !agentId || !requestId || !this.hub.approvedRequest) throw denied();
    const load = () =>
      this.repository.transaction(
        { personaIds: [identity.personaId], tokenIds: [identity.tokenId] },
        (tx) => this.sourceBinding(identity, tx, accountRef, agentId),
      );
    const before = await load();
    const row = await this.hub
      .approvedRequest(before.context, agentId, requestId)
      .catch(() => null);
    if (
      !row?.approvedActive ||
      row.estado !== "approved" ||
      row.requestId !== requestId ||
      row.agentId !== agentId ||
      row.clientId !== before.context.grant.clientId ||
      JSON.stringify(await load()) !== JSON.stringify(before)
    )
      throw denied();
    return {
      accountRef,
      localGrantId: before.localId,
      agentId,
      requestId,
      clientId: row.clientId,
      roundId: row.roundId,
      revision: row.revision,
      estado: row.estado,
    };
  }

  private choices(binding: Binding) {
    const grant = binding.context.grant;
    if (!binding.actions.includes("preparar_acao")) return [];
    return (this.reviews?.catalog ?? []).filter(
      (a) =>
        a.clientId === grant.clientId &&
        grant.agentIds.includes(a.agentId) &&
        binding.actionKeys.includes(actionKey(a)),
    );
  }

  private async checkAgent(binding: Binding, agentId: string) {
    if (!this.choices(binding).some((a) => a.agentId === agentId)) throw denied();
    const context = binding.context;
    const rows = await this.hub.agents(
      { ...context, grant: { ...context.grant, agentIds: [agentId] } },
      0,
      1,
    );
    if (rows.length !== 1 || rows[0]?.agentId !== agentId) throw denied();
  }

  private async authorizeReview(input: ActionReview) {
    const load = async () => {
      const selected = (await this.snapshot(input.identity)).find(
        (b) =>
          b.accountRef === input.accountRef &&
          b.localId === input.grantId &&
          b.context.grant.revision === input.revision &&
          b.context.grant.clientId === input.clientId,
      );
      if (
        !selected ||
        !this.choices(selected).some(
          (a) => actionKey(a) === input.key && a.agentId === input.agentId,
        )
      )
        throw denied();
      return selected;
    };
    const before = await load();
    await this.checkAgent(before, input.agentId);
    if (JSON.stringify(before) !== JSON.stringify(await load())) throw denied();
  }

  async reviewAction(id: string, actor: ActionReviewActor): Promise<VerifiedReview> {
    if (!this.reviews) throw denied();
    return this.reviews
      .verify(id, actor, (input) => this.authorizeReview(input))
      .catch(() => {
        throw denied();
      });
  }

  async resolve(identity: ConsumerIdentity): Promise<PersonaManagementAccess | null> {
    const initial = await this.snapshot(identity).catch(() => []);
    if (!initial.length) return null;
    const tools: GestaoPersonaToolName[] = [
      "listar_contas_autorizadas",
      "listar_agentes_da_conta",
      "consultar_pedidos_de_acesso",
    ];
    if (initial.some((b) => this.choices(b).length)) tools.push(...ACTION_REQUEST_TOOLS);
    if (initial.some((b) => b.actions.includes("solicitar"))) tools.push("solicitar_acesso_agente");
    if (initial.some((b) => b.actions.includes("reenviar")))
      tools.push("reenviar_pedido_de_acesso");
    return {
      tools,
      invoke: async (name, args) => {
        if (!tools.some((t) => t === name)) throw denied();
        const selected =
          name === "listar_contas_autorizadas"
            ? initial
            : initial.filter(
                (b) =>
                  b.accountRef === args.accountRef &&
                  (args.clientId === undefined || b.context.grant.clientId === args.clientId),
              );
        if (!selected.length) throw denied();
        const check = async () => {
          const current = await this.snapshot(identity);
          if (
            selected.some(
              (b) =>
                !current.some(
                  (c) => c.localId === b.localId && JSON.stringify(c) === JSON.stringify(b),
                ),
            )
          )
            throw denied();
        };
        await check();
        let value: unknown;
        try {
          value = await this.dispatch(name, args, selected, identity);
        } catch (error) {
          if (error instanceof PersonaV2Error) throw error;
          if (error instanceof GestaoFailure && error.code === "GESTAO_FORBIDDEN") throw denied();
          throw new PersonaV2Error(
            "CAPABILITY_UNAVAILABLE",
            "Resultado não confirmado. Confira no console antes de prosseguir. Não repita a tentativa.",
          );
        }
        await check();
        return value;
      },
    };
  }

  private async dispatch(
    name: string,
    args: Record<string, unknown>,
    selected: Binding[],
    identity: ConsumerIdentity,
  ): Promise<unknown> {
    if (name === "listar_contas_autorizadas") {
      listarContasAutorizadasSchema.parse(args);
      const accounts = await Promise.all(
        selected.map(async ({ accountRef, actions, context }) => {
          try {
            await this.hub.agents(context, 0, 1);
          } catch (error) {
            if (error instanceof GestaoFailure && error.code === "GESTAO_FORBIDDEN") return null;
            throw error;
          }
          const { clientId, agentIds, expiresAt } = context.grant;
          return { accountRef, clientId, agentIds, actions, expiresAt };
        }),
      );
      return accounts.filter((a) => a !== null);
    }
    const context = selected[0]?.context;
    if (!context || selected.length !== 1) throw denied();
    if (this.reviews && ACTION_REQUEST_TOOLS.some((t) => t === name)) {
      const binding = selected[0]!;
      if (name === "listar_acoes_autorizadas") {
        const { agentId } = actionCatalogSchema.parse(args);
        await this.checkAgent(binding, agentId);
        return {
          items: this.choices(binding)
            .filter((a) => a.agentId === agentId)
            .map(actionChoice),
        };
      }
      const { agentId, key, accountRef, attemptId } = actionRequestSchema.parse(args);
      const action = this.choices(binding).find(
        (a) => a.agentId === agentId && actionKey(a) === key,
      );
      if (!action) throw denied();
      await this.checkAgent(binding, agentId);
      return this.reviews.request(
        {
          identity,
          accountRef,
          revision: context.grant.revision,
          clientId: action.clientId,
          grantId: binding.localId,
          key,
          agentId,
          attemptId,
        },
        action.definitionHash,
        name === "solicitar_revisao_acao",
      );
    }
    const { agentIds, actions } = context.grant;
    const excluded = (id: string) =>
      selected[0]?.originAgentIds.includes(id) && !agentIds.includes(id);
    if (name === "listar_agentes_da_conta") {
      const { offset = 0, limit = 25 } = listarAgentesDaContaSchema.parse(args);
      return { items: await this.hub.agents(context, offset, limit), offset, limit };
    }
    if (name === "consultar_pedidos_de_acesso") {
      const {
        agentId,
        attemptId,
        offset = 0,
        limit = 25,
      } = consultarComTentativaSchema.parse(args);
      if (attemptId) {
        if (
          !agentId ||
          excluded(agentId) ||
          agentIds.includes(agentId) ||
          !actions.includes("primeiro_pedido_novo_id") ||
          args.offset !== undefined ||
          args.limit !== undefined
        )
          throw denied();
        const item = await this.hub.ownFirstRequest(context, agentId, attemptId);
        return { items: [item], offset: 0, limit: 1 };
      }
      if (agentId && !agentIds.includes(agentId)) throw denied();
      const scoped = agentId
        ? { ...context, grant: { ...context.grant, agentIds: [agentId] } }
        : context;
      return { items: await this.hub.requests(scoped, offset, limit), offset, limit };
    }
    if (name === "solicitar_acesso_agente") {
      const { agentId, attemptId } = solicitarComTentativaSchema.parse(args);
      if (excluded(agentId)) throw denied();
      const action = agentIds.includes(agentId)
        ? "primeiro_pedido_selecionados"
        : "primeiro_pedido_novo_id";
      if (!actions.includes(action)) throw denied();
      return this.hub.submitRequest(context, { agentId, attemptId, action });
    }
    if (name === "reenviar_pedido_de_acesso") {
      const { agentId, attemptId, expectedRevision, requestId } =
        reenviarComTentativaSchema.parse(args);
      if (!actions.includes("reenviar") || !agentIds.includes(agentId)) throw denied();
      return this.hub.submitRequest(context, {
        agentId,
        attemptId,
        action: "reenviar",
        requestId,
        expectedRevision,
      });
    }
    throw denied();
  }
}
