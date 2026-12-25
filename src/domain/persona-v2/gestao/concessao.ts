import type { GestaoErro } from "./erros.js";

export type GestaoAcaoConcedida =
  | "consultar"
  | "primeiro_pedido_selecionados"
  | "primeiro_pedido_novo_id"
  | "reenviar"
  | "reabrir"
  | "preparar_decisao"
  | "consultar_clientes"
  | "consultar_vinculos";

export interface GestaoVinculoGrant {
  readonly grantId: string;
  readonly accountRef: string;
  readonly clientId: string | null;
  readonly revision: number;
  readonly agentIds: readonly string[];
  readonly actions: readonly GestaoAcaoConcedida[];
  readonly newIds: boolean;
  readonly expiresAt: string | null;
}

export interface GestaoConsentimento {
  readonly connectionId: string;
  readonly perfil: "cliente" | "gestao";
  readonly personaId: string | null;
  readonly selectedGrantIds: readonly string[];
  readonly grants: readonly GestaoVinculoGrant[];
}

export interface GestaoConcessaoExemplo {
  readonly id: string;
  readonly description: string;
  readonly consentimento: GestaoConsentimento;
  readonly error: GestaoErro | null;
}
