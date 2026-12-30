import { randomUUID } from "node:crypto";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type {
  GestaoComprovante,
  GestaoDecisao,
  GestaoPedido,
  GestaoPedidoAcao,
} from "../../domain/persona-v2/gestao/acesso.js";
import { proveAccessRequestRound } from "../../domain/persona-v2/gestao/access-round.js";
import type { GestaoAccessPort } from "../../domain/ports/gestao.port.js";
import type {
  GestaoAccessCyclePort,
  GestaoAccessListFilters,
  GestaoAccessListPage,
  GestaoAgentSummary,
  GestaoPedidoActor,
  GestaoPedidoAccount,
  GestaoPedidoAuthorityPort,
  GestaoPedidoSessionPort,
} from "../../domain/ports/gestao-access-cycle.port.js";

/** Public review handle TTL — console session / confirmation, 15 minutes. */
export const GESTAO_PUBLIC_HANDLE_TTL_MS = 15 * 60 * 1000;

export interface GestaoRequestIntent {
  readonly attemptId: string;
  readonly accountRef: string;
  readonly agentId: string;
  readonly agentIds?: readonly string[];
  readonly action: "request" | "resend" | "reopen";
  readonly expectedStatus?: string;
  readonly requestId: string | null;
  readonly expectedRevision: number | null;
  readonly publicRoundRef?: string;
}

export interface GestaoDecisionIntent {
  readonly attemptId: string;
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly decision: "approve" | "reject";
  readonly publicRoundRef?: string;
}

export interface GestaoConsoleAttempt {
  readonly attemptId: string;
  readonly accountRef: string;
  readonly agentId: string;
  readonly action: "request" | "resend" | "reopen" | "approve" | "reject";
  readonly requestId: string | null;
  readonly expectedRevision: number | null;
  readonly status: "pending" | "confirmed" | "conflict" | "unknown" | "lost_response" | "forbidden";
  readonly nextAction: string;
  readonly supportId: string | null;
}

export interface GestaoConsoleRequest {
  readonly requestId: string;
  readonly publicRoundRef: string;
  readonly revision: number;
  readonly accountRef: string;
  readonly accountName: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly status: string;
  readonly deadlineAt: string | null;
  readonly resendAfter: string | null;
  readonly currentAccess: boolean;
  readonly canReopen: boolean;
  readonly outcome: string | null;
}

export interface GestaoConsolePage {
  readonly items: readonly GestaoConsoleRequest[];
  readonly complete: boolean;
  readonly pageVerified: boolean;
  readonly total?: number;
  readonly nextCursor: string | null;
  readonly filters: GestaoAccessListFilters & { readonly accountRef?: string };
}

export interface GestaoConsolePublicReview {
  readonly handle: string;
  readonly roundRef: string;
  readonly revision: number;
  readonly accountName: string;
  readonly agentName: string;
  readonly status: string;
  readonly deadlineAt: string | null;
  readonly ownerMustAuthenticate: boolean;
}

const nextFromAcao = (acao: GestaoPedidoAcao): string => {
  if (acao === "acompanhar") return "follow";
  if (acao === "conferir") return "check_attempt";
  if (acao === "nenhuma") return "stop";
  if (acao === "decidir") return "approve";
  if (acao === "reenviar") return "resend_notice";
  if (acao === "reabrir") return "reopen";
  if (acao === "solicitar") return "request";
  return "none";
};

const attemptStatus = (estado: GestaoComprovante["estado"]): GestaoConsoleAttempt["status"] => {
  if (estado === "conflict") return "conflict";
  if (estado === "lost_response") return "lost_response";
  if (estado === "unknown") return "unknown";
  if (estado === "forbidden") return "forbidden";
  return "confirmed";
};

export class GestaoPedidos implements GestaoAccessPort {
  private readonly handles = new Map<string, { token: string; expiresAt: number }>();
  private readonly now: () => number;
  private readonly handleTtlMs: number;

  constructor(
    private readonly deps: {
      readonly sessions: GestaoPedidoSessionPort;
      readonly cycle: GestaoAccessCyclePort;
      readonly authority?: GestaoPedidoAuthorityPort;
      readonly now?: () => number;
      readonly handleTtlMs?: number;
    },
  ) {
    this.now = deps.now ?? Date.now;
    this.handleTtlMs = deps.handleTtlMs ?? GESTAO_PUBLIC_HANDLE_TTL_MS;
  }

  private scoped(actor: GestaoPedidoActor | GestaoPedidoAccount): GestaoAccessCyclePort {
    const { cycle } = this.deps;
    if (!cycle.forAccessToken) return cycle;
    if (!actor.hubAccessToken) throw this.fail("GESTAO_AUTH_REQUIRED", 401, "Sessão indisponível.");
    return cycle.forAccessToken(actor.hubAccessToken);
  }

  async listAgents(sessionId: string, accountRef: string): Promise<readonly GestaoAgentSummary[]> {
    const account = await this.requireAccount(sessionId, "cliente", accountRef);
    return this.scoped(account).listAgents({ clientId: account.clientId });
  }

  async listClientRequests(
    sessionId: string,
    accountRef: string,
    filters: GestaoAccessListFilters,
  ): Promise<GestaoConsolePage> {
    const account = await this.requireAccount(sessionId, "cliente", accountRef);
    const page = await this.scoped(account).listClientRequests({
      clientId: account.clientId,
      filters,
    });
    return this.toPage(page, { ...filters, accountRef }, account.accountRef, account.displayName);
  }

  async listInbox(sessionId: string, filters: GestaoAccessListFilters): Promise<GestaoConsolePage> {
    const actor = await this.deps.sessions.require(sessionId, "gestao");
    if (!actor.userId) {
      throw this.fail("GESTAO_AUTH_REQUIRED", 401, "Sessão de gestão ausente.");
    }
    const page = await this.scoped(actor).listOwnerRequests({
      ownerUserId: actor.userId,
      filters,
    });
    return this.toPage(page, filters, "", "");
  }

  async submitRequest(
    sessionId: string,
    intent: GestaoRequestIntent,
  ): Promise<GestaoConsoleAttempt> {
    const account = await this.requireAccount(sessionId, "cliente", intent.accountRef);
    const agentIds = this.uniqueAgentIds(intent);
    await this.assertGranted(sessionId, account.accountRef, intent.action, agentIds);
    const existing = await this.scoped(account).readPair({
      clientId: account.clientId,
      agentId: intent.agentId,
      viewer: "client",
    });
    if (intent.action === "request") {
      if (existing) {
        return this.attemptFromPedido(
          intent,
          existing,
          "confirmed",
          existing.eligibleActions[0] ?? "acompanhar",
        );
      }
      const sets = await this.scoped(account).requestAccess(account.clientId, agentIds);
      return this.attemptFromSets(intent, sets);
    }
    if (!existing || !intent.requestId) {
      throw this.fail("GESTAO_VALIDATION", 400, "Pedido existente exige requestId e revisão.");
    }
    if (!intent.expectedRevision)
      throw this.fail(
        "GESTAO_VERSION_CONFLICT",
        409,
        "Confira a revisão do pedido antes de continuar.",
      );
    this.assertRound(intent.requestId, existing, intent.publicRoundRef, intent.expectedRevision);
    if (
      (intent.action === "reopen" || intent.expectedStatus) &&
      intent.expectedStatus !== existing.estado
    )
      throw this.fail(
        "GESTAO_VERSION_CONFLICT",
        409,
        "A situação do pedido mudou. Atualize a lista.",
      );
    if (intent.action === "resend" && existing.estado !== "pending") {
      throw this.fail("GESTAO_VERSION_CONFLICT", 409, "Recarregue a revisão antes de reenviar.");
    }
    if (
      intent.action === "reopen" &&
      existing.estado !== "rejected" &&
      existing.estado !== "expired" &&
      existing.estado !== "revoked" &&
      existing.estado !== "approved"
    ) {
      throw this.fail("GESTAO_VERSION_CONFLICT", 409, "Recarregue a revisão antes de reabrir.");
    }
    const sets = await this.scoped(account).requestAccess(account.clientId, [intent.agentId], {
      action: intent.action,
      requestId: intent.requestId,
      expectedRevision: intent.expectedRevision,
      expectedStatus: existing.estado,
    });
    return this.attemptFromSets(intent, sets);
  }

  async decideInbox(
    sessionId: string,
    intent: GestaoDecisionIntent,
    verifyPreparation?: (userId: string) => Promise<void>,
  ): Promise<GestaoConsoleAttempt> {
    const actor = await this.deps.sessions.require(sessionId, "gestao");
    if (!actor.userId) {
      throw this.fail("GESTAO_AUTH_REQUIRED", 401, "Sessão de gestão ausente.");
    }
    const pair = await this.pairForRequest(intent.requestId, actor);
    // Replay must not CAS against the post-decision revision.
    const previous = await this.scoped(actor).readAttempt(intent.attemptId);
    if (!previous) {
      this.assertRound(intent.requestId, pair, intent.publicRoundRef, intent.expectedRevision);
    }
    if (verifyPreparation) {
      await verifyPreparation(actor.userId);
      const current = await this.deps.sessions.require(sessionId, "gestao");
      if (current.userId !== actor.userId)
        throw this.fail("GESTAO_AUTH_REQUIRED", 401, "Sessão de gestão ausente.");
    }
    const comprovante = await this.scoped(actor).decide({
      attemptId: intent.attemptId,
      requestId: intent.requestId,
      expectedRevision: intent.expectedRevision,
      action: intent.decision,
      actorUserId: actor.userId,
      ...(intent.publicRoundRef ? { publicRef: intent.publicRoundRef } : {}),
    });
    return this.attemptFromComprovante(intent, comprovante);
  }

  async readAttempt(
    sessionId: string,
    perfil: "cliente" | "gestao",
    attemptId: string,
    accountRef?: string,
  ): Promise<GestaoConsoleAttempt> {
    const actor =
      perfil === "cliente" && accountRef
        ? await this.requireAccount(sessionId, "cliente", accountRef)
        : await this.deps.sessions.require(sessionId, perfil);
    const comprovante = await this.scoped(actor).readAttempt(attemptId);
    if (!comprovante) {
      throw this.fail(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        "Não foi possível confirmar o resultado desta tentativa. Consulte o pedido pela conta.",
      );
    }
    return {
      attemptId: comprovante.attemptId,
      accountRef: accountRef ?? "",
      agentId: "",
      action: "request",
      requestId: comprovante.requestId,
      expectedRevision: comprovante.revision,
      status: attemptStatus(comprovante.estado),
      nextAction: nextFromAcao(comprovante.nextAction),
      supportId: comprovante.supportId,
    };
  }

  async reviewPublicLink(codigo: string): Promise<GestaoConsolePublicReview> {
    const view = await this.deps.cycle.readPublicReview(codigo);
    if (!view || view.tokenStatus === "missing") {
      throw this.fail(
        "GESTAO_VALIDATION",
        400,
        "Não foi possível abrir a revisão. O link não executa decisão.",
      );
    }
    const handle = randomUUID();
    this.handles.set(handle, { token: codigo, expiresAt: this.now() + this.handleTtlMs });
    return {
      handle,
      roundRef: view.roundId ?? "",
      revision: view.revision ?? 0,
      accountName: view.clientName,
      agentName: view.agentName ?? view.agentId,
      status: view.estado === "pending" ? "pending" : "unknown",
      deadlineAt: null,
      ownerMustAuthenticate: true,
    };
  }

  async statusPublicLink(codigo: string): Promise<GestaoConsolePublicReview> {
    const view = await this.deps.cycle.readPublicStatus(codigo);
    if (!view) {
      throw this.fail("GESTAO_VALIDATION", 400, "Não foi possível consultar o estado do link.");
    }
    return {
      handle: "",
      roundRef: view.roundId ?? "",
      revision: view.revision ?? 0,
      accountName: view.clientName,
      agentName: view.agentName ?? view.agentId,
      status: view.estado,
      deadlineAt: null,
      ownerMustAuthenticate: true,
    };
  }

  async decidePublicLink(
    handle: string,
    intent: GestaoDecisionIntent,
  ): Promise<GestaoConsoleAttempt> {
    const stored = this.handles.get(handle);
    if (!stored || stored.expiresAt <= this.now()) {
      this.handles.delete(handle);
      throw this.fail(
        "GESTAO_VERSION_CONFLICT",
        409,
        "A revisão não corresponde à rodada vigente.",
      );
    }
    const proof = {
      ...(intent.publicRoundRef ? { publicRef: intent.publicRoundRef } : {}),
      expectedRevision: intent.expectedRevision,
    };
    const comprovante =
      intent.decision === "approve"
        ? await this.deps.cycle.approveByPublicToken(stored.token, intent.attemptId, proof)
        : await this.deps.cycle.rejectByPublicToken(stored.token, intent.attemptId, proof);
    return this.attemptFromComprovante(intent, comprovante);
  }

  async readPair(input: {
    sessionId: string;
    accountRef: string;
    agentId: string;
  }): Promise<GestaoPedido | null> {
    const account = await this.requireAccount(input.sessionId, "cliente", input.accountRef);
    return this.scoped(account).readPair({
      clientId: account.clientId,
      agentId: input.agentId,
      viewer: "client",
    });
  }

  async decide(decision: GestaoDecisao): Promise<GestaoComprovante> {
    return this.deps.cycle.decide(decision);
  }

  async attempt(attemptId: string): Promise<GestaoComprovante> {
    const comprovante = await this.deps.cycle.readAttempt(attemptId);
    if (!comprovante) {
      throw this.fail(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        "Não foi possível confirmar o resultado desta tentativa.",
      );
    }
    return comprovante;
  }

  private async requireAccount(
    sessionId: string,
    perfil: "cliente" | "gestao",
    accountRef: string,
  ): Promise<GestaoPedidoAccount> {
    const actor = await this.deps.sessions.require(sessionId, perfil);
    const account = await this.deps.sessions.resolveAccount(actor, accountRef);
    if (account.status !== "active") {
      throw this.fail(
        "GESTAO_FORBIDDEN",
        403,
        "Resolva o cadastro ou o bloqueio da conta antes de pedir acesso.",
      );
    }
    return account;
  }

  private async assertGranted(
    sessionId: string,
    accountRef: string,
    action: GestaoRequestIntent["action"],
    agentIds: readonly string[],
  ): Promise<void> {
    if (!this.deps.authority) {
      return;
    }
    const actor = await this.deps.sessions.require(sessionId, "cliente");
    const account = await this.deps.sessions.resolveAccount(actor, accountRef);
    const grant = await this.deps.authority.read(actor, account);
    if (!grant.actions.has(action)) {
      throw this.fail("GESTAO_FORBIDDEN", 403, "A conta não autoriza esta ação.");
    }
    if (grant.allowedAgentIds === "any") {
      return;
    }
    const allowed = new Set(grant.allowedAgentIds);
    if (agentIds.some((id) => !allowed.has(id))) {
      throw this.fail("GESTAO_FORBIDDEN", 403, "O agente está fora do escopo desta conta.");
    }
  }

  private uniqueAgentIds(intent: GestaoRequestIntent): readonly string[] {
    const ids = intent.agentIds ?? [intent.agentId];
    const unique = [...new Set(ids.filter((id) => id.length > 0))];
    if (!unique.includes(intent.agentId) || (intent.action !== "request" && unique.length !== 1))
      throw this.fail("GESTAO_VALIDATION", 400, "Confira o agente do pedido.");
    if (unique.length < 1 || unique.length > 100) {
      throw this.fail("GESTAO_VALIDATION", 400, "Informe de 1 a 100 agentes.");
    }
    return unique;
  }

  private assertRound(
    requestId: string,
    pedido: GestaoPedido,
    publicRef: string | undefined,
    expectedRevision: number | null | undefined,
  ): void {
    const resolution = proveAccessRequestRound({
      requestId,
      pedido: { ...pedido, publicRef: pedido.publicRef ?? pedido.roundId },
      publicRef,
      expectedRevision: expectedRevision ?? undefined,
    });
    if (!resolution.ok) {
      throw this.fail(
        resolution.reason === "not_found" ? "GESTAO_VALIDATION" : "GESTAO_VERSION_CONFLICT",
        resolution.reason === "not_found" ? 400 : 409,
        "Informe a referência da rodada ou a revisão vista. A revisão ausente não é a mais nova.",
      );
    }
  }

  private async pairForRequest(requestId: string, actor: GestaoPedidoActor): Promise<GestaoPedido> {
    const page = await this.scoped(actor).listOwnerRequests({
      ownerUserId: actor.userId ?? "",
      filters: { requestId, pageSize: 1 },
    });
    const found = page.items.find((item) => item.pedido.requestId === requestId);
    if (found && page.complete && page.items.length === 1) {
      return { ...found.pedido, publicRef: found.publicRef };
    }
    if (!page.complete) {
      throw this.fail(
        "GESTAO_VALIDATION",
        400,
        "A página está incompleta. Isso não significa ausência de pedidos.",
      );
    }
    throw this.fail("GESTAO_FORBIDDEN", 403, "Pedido indisponível neste perfil.");
  }

  private toPage(
    page: GestaoAccessListPage,
    filters: GestaoAccessListFilters & { readonly accountRef?: string },
    accountRef: string,
    accountName: string,
  ): GestaoConsolePage {
    return {
      items: page.items.map((item) => ({
        requestId: item.pedido.requestId,
        publicRoundRef: item.publicRef,
        revision: item.pedido.revision,
        accountRef: accountRef || item.pedido.clientId,
        accountName: item.accountName || accountName,
        agentId: item.pedido.agentId,
        agentName: item.agentName,
        status: item.pedido.estado,
        deadlineAt: item.deadlineAt,
        resendAfter: item.pedido.retryAfter,
        currentAccess: item.currentAccess,
        canReopen: item.canReopen === true && !item.currentAccess,
        outcome:
          item.pedido.eligibleActions.includes("acompanhar") && item.pedido.retryAfter
            ? "debounced"
            : null,
      })),
      complete: page.complete === true,
      pageVerified: page.pageVerified === true,
      total: page.total,
      nextCursor: page.nextCursor,
      filters,
    };
  }

  private attemptFromPedido(
    intent: GestaoRequestIntent,
    pedido: GestaoPedido,
    status: GestaoConsoleAttempt["status"],
    acao: GestaoPedidoAcao,
  ): GestaoConsoleAttempt {
    return {
      attemptId: intent.attemptId,
      accountRef: intent.accountRef,
      agentId: intent.agentId,
      action: intent.action,
      requestId: pedido.requestId,
      expectedRevision: pedido.revision,
      status,
      nextAction: nextFromAcao(acao),
      supportId: intent.attemptId,
    };
  }

  private attemptFromSets(
    intent: GestaoRequestIntent,
    sets: {
      readonly requested: readonly string[];
      readonly alreadyApproved: readonly string[];
      readonly newRequests: readonly string[];
      readonly reopened: readonly string[];
      readonly debounced: readonly string[];
    },
  ): GestaoConsoleAttempt {
    const id = intent.agentId;
    let next: GestaoPedidoAcao = "acompanhar";
    if (sets.alreadyApproved.includes(id)) {
      next = "conferir";
    }
    return {
      attemptId: intent.attemptId,
      accountRef: intent.accountRef,
      agentId: intent.agentId,
      action: intent.action,
      requestId: intent.requestId,
      expectedRevision: intent.expectedRevision,
      status: "confirmed",
      nextAction: sets.debounced.includes(id) ? "debounced" : nextFromAcao(next),
      supportId: intent.attemptId,
    };
  }

  private attemptFromComprovante(
    intent: GestaoDecisionIntent | GestaoRequestIntent,
    comprovante: GestaoComprovante,
  ): GestaoConsoleAttempt {
    return {
      attemptId: comprovante.attemptId,
      accountRef: "accountRef" in intent ? intent.accountRef : "",
      agentId: "agentId" in intent ? intent.agentId : "",
      action: "decision" in intent ? intent.decision : intent.action,
      requestId: comprovante.requestId,
      expectedRevision: comprovante.revision,
      status: attemptStatus(comprovante.estado),
      nextAction: nextFromAcao(comprovante.nextAction),
      supportId: comprovante.supportId,
    };
  }

  private fail(
    code: GestaoFailure["code"],
    status: GestaoFailure["httpStatus"],
    message: string,
  ): GestaoFailure {
    return new GestaoFailure(code, status, randomUUID(), message);
  }
}
