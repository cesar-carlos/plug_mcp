import type { GestaoErro } from "./erros.js";

export type GestaoPreviaEstado =
  | "valid"
  | "account_mismatch"
  | "identity_mismatch"
  | "duplicate"
  | "committed_unconfirmed"
  | "expired"
  | "cancelled";

export interface GestaoPreviaFonte {
  readonly attemptId: string;
  readonly personaId: string;
  readonly expectedClientId: string;
  readonly observedClientId: string | null;
  readonly agentId: string;
  readonly database: string;
  readonly dialect: "postgres" | "mssql" | "sybase";
  readonly identityHash: string | null;
  readonly revision: number;
  readonly estado: GestaoPreviaEstado;
  readonly existingSourceId: string | null;
}

export interface GestaoResultadoFonte {
  readonly attemptId: string;
  readonly sourceId: string | null;
  readonly committed: boolean;
  readonly responseLost: boolean;
  readonly nextAction: "abrir" | "conferir" | "nova_previa" | "entrar_com_conta" | "nenhuma";
}

export interface GestaoFonteExemplo {
  readonly id: string;
  readonly description: string;
  readonly previa: GestaoPreviaFonte;
  readonly resultado: GestaoResultadoFonte;
  readonly error: GestaoErro | null;
}
