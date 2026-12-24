import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  GESTAO_F05_STORAGE_REVIEW,
  GESTAO_F05_UI_INITIAL,
  onAccountChange,
  onPermissionDenied,
  onPushFailure,
  onPushKeyResult,
  persistenciaAlemDaSessaoPermitida,
  shouldRequestNotificationPermission,
} from "./gestao-dispositivos";

describe("F05 armazenamento e permissão de push", () => {
  it("keeps local-read and subscription markers in session memory", () => {
    expect(GESTAO_F05_STORAGE_REVIEW.snapshot).toBe("memory-while-session");
    expect(GESTAO_F05_STORAGE_REVIEW.localStorage).toBe(false);
    expect(GESTAO_F05_STORAGE_REVIEW.sessionStorage).toBe(false);
    expect(GESTAO_F05_STORAGE_REVIEW.serviceWorker).toBe(false);
    expect(GESTAO_F05_STORAGE_REVIEW.apiCache).toBe(false);
    expect(persistenciaAlemDaSessaoPermitida()).toBe(false);
    expect(GESTAO_F05_UI_INITIAL.serviceWorkerRegistered).toBe(false);
    expect(GESTAO_F05_UI_INITIAL.consoleUsable).toBe(true);
  });

  it("does not ask permission before push is available", () => {
    expect(shouldRequestNotificationPermission(GESTAO_F05_UI_INITIAL)).toBe(false);
    const waiting = onPushKeyResult(GESTAO_F05_UI_INITIAL, true);
    expect(shouldRequestNotificationPermission(waiting)).toBe(true);
    const denied = onPermissionDenied(waiting);
    expect(denied.status).toBe("refused");
    expect(denied.consoleUsable).toBe(true);
    expect(shouldRequestNotificationPermission(denied)).toBe(false);
    expect(onPushKeyResult(GESTAO_F05_UI_INITIAL, false).status).toBe("absent");
  });

  it("preserves the console after push failure and clears state on account change", () => {
    const failed = onPushFailure(GESTAO_F05_UI_INITIAL, "Falha de push simulada");
    expect(failed.consoleUsable).toBe(true);
    expect(failed.status).toBe("failed");
    const switched = onAccountChange(
      { ...failed, subscribedInstallationId: "install-a", snapshotExpiresAt: "soon" },
      "account-b",
    );
    expect(switched.accountId).toBe("account-b");
    expect(switched.subscribedInstallationId).toBeNull();
    expect(switched.snapshotExpiresAt).toBeNull();
    expect(switched.lastPushError).toBeNull();
  });

  it("does not register a service worker in the isolated screen", () => {
    const vue = readFileSync(resolve("src/persona-v2/GestaoDispositivos.vue"), "utf8");
    expect(vue).toContain('aria-live="polite"');
    expect(vue).toContain('type="button"');
    expect(vue).not.toMatch(/navigator\.serviceWorker|service-worker\.js|serviceWorker\.register/i);
    expect(vue).toContain("props.services.pushAvailable()");
    expect(vue).not.toContain("simularFalhaPush");
  });
});
