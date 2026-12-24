/** F10 pairing, profile and installation recovery. Distinct from F02 source recover. */

export const GESTAO_F10_CONTINUATION_TTL_MS = 15 * 60 * 1000;

export const GESTAO_F10_PIN_GAPS = [
  "WINDOWS_PLUG_AGENTE_COOPERATION_UNAVAILABLE",
  "PRISMA_TWO_REPLICAS_NOT_AVAILABLE",
  "NO_LIVE_SOCKET_F04",
  "NO_F03_PRODUCTION_CATALOG",
  "NO_F09_ADMIN_GLOBAL",
  "NO_ODBC_OR_LOCAL_HISTORY_RESTORE",
] as const;

export type GestaoF10PinGap = (typeof GESTAO_F10_PIN_GAPS)[number];

export type GestaoInstalacaoAcao = "recuperar_instalacao";

export type GestaoInstalacaoEstado = "pendente" | "rotacionada" | "expirada";

export type GestaoLimpezaProvisoria =
  "not_requested" | "pending" | "ineligible" | "retired" | "unknown";

export type GestaoInstalacaoMotivo =
  | "reserva_ativa"
  | "instalacao_alterada"
  | "revisao_perfil_antiga"
  | "prova_instalacao_ausente"
  | "identidade_nao_agent"
  | "fonte_f02";

export interface GestaoOwnerSessao {
  readonly userId: string;
  readonly role: "user" | "admin";
}

export interface GestaoAgentSessao {
  readonly userId: string;
  readonly agentId: string;
  readonly role: "agent";
}

export interface GestaoAgenteOriginal {
  readonly agentId: string;
  readonly ownerUserId: string;
  readonly status: "active" | "inactive";
  readonly installationVersion: number;
  readonly profileVersion: number;
  readonly reserved: boolean;
  readonly connectedOnThisInstance: boolean;
}

export interface GestaoContinuacao {
  readonly continuationId: string;
  readonly agentId: string;
  readonly ownerUserId: string;
  readonly expectedInstallationVersion: number;
  readonly action: GestaoInstalacaoAcao;
  readonly expiresAt: string;
  readonly estado: GestaoInstalacaoEstado;
  readonly cooperacaoAgente: boolean;
}

export interface GestaoRotacaoResultado {
  readonly kind: "rotacao";
  readonly agentId: string;
  readonly installationId: string;
  readonly installationVersion: number;
  readonly rotated: true;
  readonly registered: false;
  readonly profileSynced: false;
  readonly sourceUsageRestored: false;
  readonly provisionalCleanup: GestaoLimpezaProvisoria;
}

export interface GestaoRecuperacaoPendente {
  readonly kind: "pendente";
  readonly continuationId: string;
  readonly agentId: string;
  readonly expectedInstallationVersion: number;
  readonly motivo: "prova_instalacao_ausente";
  readonly cooperacaoAgente: false;
  readonly rotated: false;
  readonly registered: false;
  readonly provisionalCleanup: "not_requested";
}

export type GestaoRecuperacaoResultado = GestaoRotacaoResultado | GestaoRecuperacaoPendente;

export interface GestaoLoginInstalacao {
  readonly agentId: string;
  readonly loggedIn: true;
  readonly registered: boolean;
}

export interface GestaoRegistroInstalacao {
  readonly agentId: string;
  readonly registered: boolean;
  readonly ownerUserId: string | null;
}

export interface GestaoPerfilInstalacao {
  readonly agentId: string;
  readonly identity: "agent";
  readonly profileVersion: number;
  readonly installationVersion: number;
}

export interface GestaoF10Clock {
  now(): Date;
}

export const GESTAO_F10_FONTE_RECOVER_PATH =
  "/api/admin/personas/:personaId/fontes/:fonteId/recuperar" as const;
