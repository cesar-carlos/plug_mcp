/** F05 browser storage review. No service worker in this slice. */

export const GESTAO_F05_STORAGE_REVIEW = {
  snapshot: "memory-while-session",
  subscriptionMarker: "memory-while-session",
  localStorage: false,
  sessionStorage: false,
  indexedDb: false,
  serviceWorker: false,
  apiCache: false,
  reason:
    "Persistência além da sessão ou registro persistente da instalação exige revisão específica da regra do navegador. Esta fatia limita o estado a memória da sessão e não registra service worker.",
} as const;

export type GestaoDispositivosPermission = "default" | "granted" | "denied";

export type GestaoDispositivosUiStatus =
  "idle" | "waiting" | "refused" | "absent" | "failed" | "ready";

export interface GestaoDispositivosUiState {
  readonly accountId: string | null;
  readonly permission: GestaoDispositivosPermission;
  readonly pushAvailable: boolean | null;
  readonly subscribedInstallationId: string | null;
  readonly snapshotExpiresAt: string | null;
  readonly consoleUsable: true;
  readonly lastPushError: string | null;
  readonly status: GestaoDispositivosUiStatus;
  readonly serviceWorkerRegistered: false;
}

export const GESTAO_F05_UI_INITIAL: GestaoDispositivosUiState = {
  accountId: null,
  permission: "default",
  pushAvailable: null,
  subscribedInstallationId: null,
  snapshotExpiresAt: null,
  consoleUsable: true,
  lastPushError: null,
  status: "idle",
  serviceWorkerRegistered: false,
};

export function shouldRequestNotificationPermission(state: GestaoDispositivosUiState): boolean {
  return state.pushAvailable === true && state.permission === "default";
}

export function onPushKeyResult(
  state: GestaoDispositivosUiState,
  enabled: boolean,
): GestaoDispositivosUiState {
  return {
    ...state,
    pushAvailable: enabled,
    status: enabled ? "ready" : "absent",
    consoleUsable: true,
    serviceWorkerRegistered: false,
  };
}

export function onPermissionDenied(state: GestaoDispositivosUiState): GestaoDispositivosUiState {
  return {
    ...state,
    permission: "denied",
    status: "refused",
    consoleUsable: true,
    serviceWorkerRegistered: false,
  };
}

export function onPushFailure(
  state: GestaoDispositivosUiState,
  message: string,
): GestaoDispositivosUiState {
  return {
    ...state,
    lastPushError: message,
    status: "failed",
    consoleUsable: true,
    serviceWorkerRegistered: false,
  };
}

export function onAccountChange(
  state: GestaoDispositivosUiState,
  nextAccountId: string,
): GestaoDispositivosUiState {
  return {
    ...GESTAO_F05_UI_INITIAL,
    accountId: nextAccountId,
    consoleUsable: true,
    status: "idle",
  };
}

export function persistenciaAlemDaSessaoPermitida(): false {
  return (
    GESTAO_F05_STORAGE_REVIEW.localStorage ||
    GESTAO_F05_STORAGE_REVIEW.sessionStorage ||
    GESTAO_F05_STORAGE_REVIEW.indexedDb ||
    GESTAO_F05_STORAGE_REVIEW.serviceWorker
  );
}
