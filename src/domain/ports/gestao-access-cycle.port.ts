import type {
  GestaoComprovante,
  GestaoDecisao,
  GestaoPedido,
  GestaoPublicLinkView,
  GestaoRequestSets,
} from "../persona-v2/gestao/acesso.js";

/** Optional round proof forwarded on H059/H060. Hub token remains the link key. */
export interface GestaoPublicDecisionProof {
  readonly publicRef?: string;
  readonly expectedRevision?: number;
}

export interface AccessRetry {
  readonly requestId: string;
  readonly action: "resend" | "reopen";
  readonly expectedStatus: string;
  readonly expectedRevision: number;
}
export interface GestaoAccessListFilters {
  readonly requestId?: string;
  readonly status?: string;
  readonly agentId?: string;
  readonly query?: string;
  readonly pageSize?: number;
  readonly cursor?: string;
}

export interface GestaoAccessListItem {
  readonly pedido: GestaoPedido;
  readonly publicRef: string;
  readonly accountName: string;
  readonly agentName: string;
  readonly currentAccess: boolean;
  readonly canReopen?: boolean;
  readonly deadlineAt: string | null;
}

export interface GestaoAccessListPage {
  readonly items: readonly GestaoAccessListItem[];
  readonly complete: boolean;
  readonly pageVerified?: boolean;
  readonly total?: number;
  readonly nextCursor: string | null;
}

export interface GestaoAgentSummary {
  readonly agentId: string;
  readonly displayName: string;
  readonly catalogActive: boolean;
  readonly accessStatus: GestaoPedido["estado"] | "none";
  readonly connectedObserved: boolean;
}

/**
 * Typed H02 cycle for M03. GET helpers must not write except
 * {@link GestaoAccessCyclePort.readPublicStatus}, which may expire only the
 * pending row of the same round.
 */
export interface GestaoAccessCyclePort {
  forAccessToken?(token: string): GestaoAccessCyclePort;
  readPair(input: {
    readonly clientId: string;
    readonly agentId: string;
    readonly viewer: "client" | "owner";
  }): Promise<GestaoPedido | null>;
  decide(decision: GestaoDecisao): Promise<GestaoComprovante>;
  readAttempt(attemptId: string): Promise<GestaoComprovante | null>;
  readPublicReview(token: string): Promise<GestaoPublicLinkView | null>;
  readPublicStatus(token: string): Promise<GestaoPublicLinkView | null>;
  approveByPublicToken(
    token: string,
    attemptId: string,
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante>;
  rejectByPublicToken(
    token: string,
    attemptId: string,
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante>;
  requestAccess(
    clientId: string,
    agentIds: readonly string[],
    retry?: AccessRetry,
  ): Promise<GestaoRequestSets>;
  listClientRequests(input: {
    readonly clientId: string;
    readonly filters: GestaoAccessListFilters;
  }): Promise<GestaoAccessListPage>;
  listOwnerRequests(input: {
    readonly ownerUserId: string;
    readonly filters: GestaoAccessListFilters;
  }): Promise<GestaoAccessListPage>;
  listAgents(input: { readonly clientId: string }): Promise<readonly GestaoAgentSummary[]>;
}

export interface GestaoPedidoActor {
  readonly sessionId: string;
  readonly perfil: "cliente" | "gestao";
  readonly subjectId: string;
  readonly clientId: string | null;
  readonly userId: string | null;
  readonly accountRef: string | null;
  readonly displayName: string;
  readonly hubAccessToken: string;
}

export interface GestaoPedidoAccount {
  readonly hubAccessToken?: string;
  readonly accountRef: string;
  readonly clientId: string;
  readonly displayName: string;
  readonly status: "active" | "pending" | "blocked" | "unknown";
  readonly own: boolean;
}

export interface GestaoPedidoSessionPort {
  require(sessionId: string, perfil: "cliente" | "gestao"): Promise<GestaoPedidoActor>;
  resolveAccount(actor: GestaoPedidoActor, accountRef: string): Promise<GestaoPedidoAccount>;
}

export interface GestaoPedidoAuthority {
  readonly allowedAgentIds: readonly string[] | "any";
  readonly actions: ReadonlySet<"request" | "resend" | "reopen">;
}

export interface GestaoPedidoAuthorityPort {
  read(actor: GestaoPedidoActor, account: GestaoPedidoAccount): Promise<GestaoPedidoAuthority>;
}
