/** Contrato HTTP de M04 para W02. P00 monta; este módulo não altera compose-persona-v2. */

export const GESTAO_FONTE_ROTAS = {
  verificar: "POST /api/admin/personas/{id}/fontes/verificar",
  confirmar: "POST /api/admin/personas/{id}/fontes",
  tentativa: "GET /api/admin/personas/{id}/fontes/tentativas/{attemptId}",
  tentativas: "GET /api/admin/personas/{id}/fontes/tentativas",
} as const;

export const GESTAO_FONTE_PATHS = {
  verificar: (personaId: string): string => `/api/admin/personas/${personaId}/fontes/verificar`,
  confirmar: (personaId: string): string => `/api/admin/personas/${personaId}/fontes`,
  tentativa: (personaId: string, attemptId: string): string =>
    `/api/admin/personas/${personaId}/fontes/tentativas/${attemptId}`,
  tentativas: (personaId: string): string => `/api/admin/personas/${personaId}/fontes/tentativas`,
} as const;

export const GESTAO_FONTE_CODES = {
  accountMismatch: "SOURCE_ACCOUNT_MISMATCH",
  revoked: "ACCESS_REVOKED",
  existing: "SOURCE_ALREADY_REGISTERED",
  expired: "PREVIEW_EXPIRED",
  unconfirmed: "RESPONSE_UNCONFIRMED",
  pending: "ACCESS_PENDING",
} as const;

export type GestaoFonteAttemptStatus =
  | "preview"
  | "saved"
  | "uncertain"
  | "expired"
  | "cancelled"
  | "revoked"
  | "existing"
  | "wrong_account"
  | "pending";
