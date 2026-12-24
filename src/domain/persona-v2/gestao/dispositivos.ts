/** F05 devices, local-read lease and push subscriptions. Isolated compose only. */

export const GESTAO_F05_VALIDITY_MS = 24 * 60 * 60 * 1000;
export const GESTAO_F05_AGENT_IDS_MIN = 1;
export const GESTAO_F05_AGENT_IDS_MAX = 100;

export const GESTAO_F05_PIN_GAPS = [
  "NO_SERVICE_WORKER_IN_THIS_SLICE",
  "SNAPSHOT_MEMORY_ONLY_WHILE_SESSION",
  "GRANT_IS_NOT_HTTP_OR_SOCKET_CREDENTIAL",
  "PUSH_PROVIDER_IS_SIMULATED",
  "PLAYWRIGHT_V12_KEYBOARD_MOBILE_NOT_IN_THIS_SLICE",
  "PRISMA_PUSH_STORE_NOT_IN_ISOLATED_MCP",
  "F06_EVENTS_NOT_IN_THIS_SLICE",
  "F07_ACTIONS_NOT_IN_THIS_SLICE",
] as const;

export type GestaoF05PinGap = (typeof GESTAO_F05_PIN_GAPS)[number];

export interface GestaoPwaOfflineGrant {
  readonly version: 1;
  readonly userId: string;
  readonly agentIds: readonly string[];
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export interface GestaoLeituraLocal {
  readonly kind: "leitura_local";
  readonly grant: GestaoPwaOfflineGrant;
  readonly validityHours: 24;
  readonly purpose: "local-read";
  readonly credential: false;
  readonly enablesTraffic: false;
  readonly enablesEffects: false;
}

export type GestaoLeituraLocalEstado =
  | GestaoLeituraLocal
  | { readonly kind: "ausente" }
  | { readonly kind: "expirada"; readonly expiredAt: string };

export interface GestaoPwaPushKey {
  readonly enabled: boolean;
  readonly publicKey: string | null;
}

export interface GestaoInscricaoResultado {
  readonly kind: "inscricao";
  readonly clientId: string;
  readonly installationId: string;
  readonly consentedInThisBrowser: true;
}

export interface GestaoDesinscricaoResultado {
  readonly kind: "desinscricao";
  readonly clientId: string;
  readonly installationId: string;
  readonly removed: boolean;
  readonly pendingCancelled: true;
}

export interface GestaoNotificacaoAberta {
  readonly kind: "notificacao";
  readonly eventId: string;
  readonly type: "access-approved" | "access-revoked";
  readonly privateData: false;
  readonly effect: false;
}

export interface GestaoTrocaContaResultado {
  readonly kind: "troca_conta";
  readonly previousClientId: string;
  readonly snapshotCleared: true;
  readonly subscriptionInvalidated: true;
}
