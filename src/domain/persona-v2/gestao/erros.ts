/** Closed failure codes for gestão. Never carry SQL, secrets, or hub messages. */

export const GESTAO_ERROR_CODES = [
  "GESTAO_AUTH_REQUIRED",
  "GESTAO_FORBIDDEN",
  "GESTAO_VALIDATION",
  "GESTAO_VERSION_CONFLICT",
  "GESTAO_LIMIT_EXCEEDED",
  "GESTAO_UNAVAILABLE",
  "GESTAO_OUTCOME_UNKNOWN",
  "GESTAO_ROLE_LOST",
  "GESTAO_REFRESH_CONSUMED",
  "GESTAO_ACCOUNT_MISMATCH",
  "GESTAO_DUPLICATE_SOURCE",
  "GESTAO_CONTRACT_VERSION_MISSING",
] as const;

export type GestaoErrorCode = (typeof GESTAO_ERROR_CODES)[number];

export type GestaoHttpStatus = 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503;

export interface GestaoErro {
  readonly code: GestaoErrorCode;
  readonly httpStatus: GestaoHttpStatus;
  readonly supportId: string;
  readonly retry: false;
}

export interface GestaoCamposPermitidos {
  readonly perfil: "cliente" | "gestao" | "admin_global";
  readonly fields: readonly string[];
}

export interface GestaoCapacidade {
  readonly id: string;
  readonly available: boolean;
  readonly reason?: GestaoErrorCode;
}

/** Closed failure for console/HTTP. Never carries SQL, secrets, or hub messages. */
export class GestaoFailure extends Error {
  readonly retry = false as const;

  constructor(
    readonly code: GestaoErrorCode,
    readonly httpStatus: GestaoHttpStatus,
    readonly supportId: string,
    message: string,
  ) {
    super(message);
    this.name = "GestaoFailure";
  }

  toErro(): GestaoErro {
    return {
      code: this.code,
      httpStatus: this.httpStatus,
      supportId: this.supportId,
      retry: false,
    };
  }
}
