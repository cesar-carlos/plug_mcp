/** F02 access leave, owner revoke, hub credential and local source maintenance. */

export type GestaoAcessoKind = "saida" | "revogacao" | "credencial_hub" | "manutencao_fonte";

export type GestaoAcessoItemOutcome =
  "removed" | "unchanged" | "absent" | "inconclusive" | "forbidden";

export type GestaoFonteManutencaoAcao = "rotate" | "recover" | "replace" | "delete";

export interface GestaoFonteImpacto {
  readonly sourceId: string;
  readonly name: string;
  readonly trained: boolean;
  readonly blockedByLeave: boolean;
}

export interface GestaoSaidaItem {
  readonly kind: "saida";
  readonly agentId: string;
  readonly outcome: GestaoAcessoItemOutcome;
  readonly impact: readonly GestaoFonteImpacto[];
  readonly trainingPreserved: true;
}

export interface GestaoSaidaLote {
  readonly kind: "saida_lote";
  readonly attemptId: string;
  readonly items: readonly GestaoSaidaItem[];
  readonly resent: false;
  readonly hubMessageIsProof: false;
  readonly hubMessage: string | null;
  readonly nextAction: "nenhuma" | "conferir";
}

export interface GestaoRevogacaoResultado {
  readonly kind: "revogacao";
  readonly agentId: string;
  readonly clientId: string;
  readonly outcome: GestaoAcessoItemOutcome;
  readonly trainingPreserved: true;
}

export interface GestaoAgenteCliente {
  readonly clientId: string;
  readonly approved: true;
}

export interface GestaoCredencialHub {
  readonly kind: "credencial_hub";
  readonly agentId: string;
  readonly present: boolean;
  /** Raw value only after an explicit protected read. Never copied into a source. */
  readonly value: string | null;
  readonly fillsSource: false;
}

export interface GestaoManutencaoFonteResultado {
  readonly kind: "manutencao_fonte";
  readonly action: GestaoFonteManutencaoAcao;
  readonly sourceId: string;
  readonly replacementSourceId: string | null;
  readonly trainingPreserved: boolean;
  readonly identityUnchanged: boolean;
  readonly accountUnchanged: boolean;
}

export const GESTAO_F02_PIN_GAPS = [
  "H006_H007_HUB_RETURNS_GENERAL_MESSAGE",
  "H008_TOKEN_IS_NOT_SOURCE_CREDENTIAL",
  "F01_REGISTRATION_IS_NOT_AGENT_ACCESS",
  "CIMD_I02_IS_NOT_PUBLIC_REGISTRATION",
  "PLAYWRIGHT_UI_NOT_IN_THIS_SLICE",
  "PRISMA_TWO_REPLICAS_NOT_IN_ISOLATED",
] as const;

export type GestaoF02PinGap = (typeof GESTAO_F02_PIN_GAPS)[number];

export const GESTAO_HUB_CLIENT_TOKEN_MAX = 512;

export const isCimdPublicId = (value: string): boolean =>
  /^(asdk_app_|connector_|templated_apps_)/.test(value);
