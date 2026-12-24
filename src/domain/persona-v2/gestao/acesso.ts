import type { GestaoErro } from "./erros.js";

export type GestaoPedidoEstado =
  "absent" | "pending" | "approved" | "rejected" | "expired" | "revoked" | "unknown";

export type GestaoPedidoAcao =
  "solicitar" | "acompanhar" | "reenviar" | "reabrir" | "decidir" | "conferir" | "nenhuma";

export interface GestaoPedido {
  readonly requestId: string;
  readonly roundId: string;
  readonly publicRef?: string;
  readonly revision: number;
  readonly clientId: string;
  readonly agentId: string;
  readonly estado: GestaoPedidoEstado;
  readonly eligibleActions: readonly GestaoPedidoAcao[];
  readonly retryAfter: string | null;
}

export interface GestaoDecisao {
  readonly attemptId: string;
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly action: "approve" | "reject";
  readonly actorUserId: string;
  /** Optional H02 round proof. Typed decide consumes it; pin REST may ignore it. */
  readonly publicRef?: string;
}

export interface GestaoComprovante {
  readonly attemptId: string;
  readonly requestId: string | null;
  readonly revision: number | null;
  readonly estado: GestaoPedidoEstado | "conflict" | "forbidden" | "lost_response";
  readonly nextAction: GestaoPedidoAcao;
  readonly supportId: string;
}

export interface GestaoAcessoExemplo {
  readonly id: string;
  readonly description: string;
  readonly pedido: GestaoPedido | null;
  readonly comprovante: GestaoComprovante;
  readonly error: GestaoErro | null;
}

/** H003/H005 five sets. `requested` is an aggregate — do not add it to newRequests/reopened. */
export interface GestaoRequestSets {
  readonly requested: readonly string[];
  readonly alreadyApproved: readonly string[];
  readonly newRequests: readonly string[];
  readonly reopened: readonly string[];
  readonly debounced: readonly string[];
}

/** H02 public-link view. Console GET must not expose clientEmail. */
export interface GestaoPublicLinkView {
  readonly requestId: string | null;
  readonly roundId: string | null;
  readonly revision: number | null;
  readonly currentRound: boolean;
  readonly estado: GestaoPedidoEstado | "forbidden";
  readonly tokenStatus: "pending" | "expired" | "superseded" | "missing";
  readonly clientEmail: string;
  readonly clientName: string;
  readonly agentId: string;
  readonly agentName?: string;
  readonly eligibleActions: readonly GestaoPedidoAcao[];
}
