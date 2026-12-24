import type { GestaoComprovante, GestaoPedido } from "../persona-v2/gestao/acesso.js";
import type { GestaoConsentimento } from "../persona-v2/gestao/concessao.js";

/** H03 proof prefix. JWT is never a management grant proof. */
export const GESTAO_HUB_PROOF_PREFIX = "mgv1_" as const;

export type GestaoOwnerCredentialKind =
  "hub_proof" | "oauth_access" | "manual_bearer" | "human_session";

export interface GestaoOwnerPrincipal {
  readonly userId: string;
  readonly hubOrigin: string;
  readonly credentialKind: GestaoOwnerCredentialKind;
  /** Hub grant proof. Required when credentialKind is hub_proof; must start with mgv1_. */
  readonly proof: string | null;
  readonly connectionId: string | null;
  readonly consent: GestaoConsentimento;
}

export interface GestaoOwnerInboxFilters {
  readonly status?: string;
  readonly agentId?: string;
  readonly cursor?: string;
  readonly pageSize?: number;
}

export interface GestaoOwnerInboxItem {
  readonly pedido: GestaoPedido;
  readonly publicRef: string;
  readonly accountName: string;
  readonly agentName: string;
  readonly ownerUserId: string;
}

export interface GestaoOwnerInboxPage {
  readonly items: readonly GestaoOwnerInboxItem[];
  readonly complete: boolean;
  readonly nextCursor: string | null;
  readonly total: number;
}

export interface GestaoOwnerHumanDecision {
  readonly attemptId: string;
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly action: "approve" | "reject";
  readonly publicRef?: string;
}

/**
 * Owner inbox as delivered by M03 against the H02 cycle.
 * T02 never calls requestAccess (T01/H03 → ClientAgentAccessRequestService).
 */
export interface GestaoOwnerInboxPort {
  listReceived(input: {
    readonly ownerUserId: string;
    readonly filters: GestaoOwnerInboxFilters;
    readonly grantedAgentIds: readonly string[];
  }): Promise<GestaoOwnerInboxPage>;
  readReceived(input: {
    readonly ownerUserId: string;
    readonly requestId: string;
  }): Promise<GestaoOwnerInboxItem | null>;
  decideHuman(input: {
    readonly actorUserId: string;
    readonly decision: GestaoOwnerHumanDecision;
  }): Promise<GestaoComprovante>;
}

export interface GestaoOwnerConsentPort {
  read(connectionId: string): Promise<GestaoConsentimento>;
}
