/**
 * MCP mirror of hub `h03.management-grants.v1`.
 * Source of truth until P00 pins `HUB_MANAGEMENT_REF`:
 * `plug_server` `src/application/management/h03_contract.v1.ts`.
 *
 * These shapes are the typed return for T01/T02/M05. They are not a public
 * REST surface: `/management/*` stays unmounted until P00.
 */

import type {
  GestaoAcaoConcedida,
  GestaoVinculoGrant,
} from "../../../domain/persona-v2/gestao/concessao.js";

export const H03_CONTRACT_VERSION = "h03.management-grants.v1" as const;

export type H03GrantProfile = "client" | "owner" | "admin";

export type H03GrantActionV1 = GestaoAcaoConcedida;

export type H03HttpStatus = 400 | 401 | 403 | 404 | 409 | 429 | 503;

export interface H03ErroV1 {
  readonly code:
    | "GESTAO_AUTH_REQUIRED"
    | "GESTAO_FORBIDDEN"
    | "GESTAO_VALIDATION"
    | "GESTAO_VERSION_CONFLICT"
    | "GESTAO_LIMIT_EXCEEDED"
    | "GESTAO_UNAVAILABLE"
    | "GESTAO_OUTCOME_UNKNOWN";
  readonly httpStatus: H03HttpStatus;
  readonly supportId: string;
  readonly retry: false;
}

export type H03ErrorCode = H03ErroV1["code"];

export type H03VinculoGrantV1 = GestaoVinculoGrant;

export interface H03ConsentimentoV1 {
  readonly connectionId: string;
  readonly perfil: "cliente" | "gestao";
  readonly personaId: string | null;
  readonly selectedGrantIds: readonly string[];
  readonly grants: readonly H03VinculoGrantV1[];
}

export interface H03IssueReceiptV1 {
  readonly grantId: string;
  readonly proof: string;
  readonly grant: H03VinculoGrantV1;
}

export interface H03AuthorizeIntentV1 {
  readonly action: H03GrantActionV1;
  readonly clientId: string | null;
  readonly agentId: string | null;
  readonly agentIds?: readonly string[];
}

export interface H03ProjectionPageV1<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
}

export interface H03PedidoMinimoV1 {
  readonly requestId: string;
  readonly agentId: string;
  readonly estado: "pending" | "approved" | "rejected" | "expired" | "revoked" | "unknown";
}

export interface H03AccessPedido {
  readonly requestId: string;
  readonly roundId: string;
  readonly revision: number;
  readonly clientId: string;
  readonly agentId: string;
  readonly estado: string;
}

export interface H03AccessRequestResult {
  readonly requested: readonly string[];
  readonly alreadyApproved: readonly string[];
  readonly reopened: readonly string[];
  readonly newRequests: readonly string[];
  readonly debounced: readonly string[];
}

export type H03Result<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: H03ErroV1 };

export const h03Ok = <T>(value: T): H03Result<T> => ({ ok: true, value });

export const h03Err = (error: H03ErroV1): H03Result<never> => ({ ok: false, error });

export const toH03VinculoGrantV1 = (input: H03VinculoGrantV1): H03VinculoGrantV1 => input;
export const toH03ConsentimentoV1 = (input: H03ConsentimentoV1): H03ConsentimentoV1 => input;
