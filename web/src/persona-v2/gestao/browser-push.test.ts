import { describe, expect, it, vi, afterEach } from "vitest";
import { changePush } from "./browser-push";
import type { GestaoJson } from "./adapter";
afterEach(() => vi.unstubAllGlobals());

function setup(initialPermission: NotificationPermission = "default") {
  const permission = vi.fn().mockResolvedValue("granted");
  const subscribe = vi.fn();
  const unsubscribe = vi.fn().mockResolvedValue(true);
  const subscription = {
    endpoint: "https://fcm.googleapis.com/path",
    toJSON: () => ({ keys: { auth: "hidden" } }),
    unsubscribe,
  };
  subscribe.mockResolvedValue(subscription);
  const userAgent = {
    scope: "",
    active: {},
    unregister: vi.fn(),
    pushManager: { subscribe, getSubscription: vi.fn().mockResolvedValue(subscription) },
  };
  const register = vi.fn((_path: string, options: { scope: string }) => {
    userAgent.scope = "https://console.test" + options.scope;
    return Promise.resolve(userAgent);
  });
  vi.stubGlobal("location", { origin: "https://console.test" });
  vi.stubGlobal("window", {
    isSecureContext: true,
    Notification: {},
    serviceWorker: {},
    PushManager: {},
  });
  vi.stubGlobal("Notification", { permission: initialPermission, requestPermission: permission });
  vi.stubGlobal("navigator", {
    onLine: true,
    serviceWorker: { register, getRegistration: vi.fn().mockResolvedValue(userAgent) },
  });
  const api = vi.fn<GestaoJson>();
  return { permission, register, api, unsubscribe };
}

describe("Notificações no navegador", () => {
  it("não cria inscrição sem consentimento ou após a perda da sessão", async () => {
    const { permission, register, api } = setup();
    permission.mockResolvedValueOnce("denied");
    expect(await changePush(api as GestaoJson, "owner", true, () => true)).toContain("recusada");
    expect(permission).toHaveBeenCalledOnce();
    await expect(changePush(api as GestaoJson, "owner", true, () => false)).rejects.toThrow();
    expect(register).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });
  it("respeita permissão bloqueada sem abrir o diálogo nem iniciar a inscrição", async () => {
    const { permission, register, api } = setup("denied");
    expect(await changePush(api as GestaoJson, "owner", true, () => true)).toContain("bloqueadas");
    expect(permission).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });
  it("reutiliza a permissão concedida e permite remover a inscrição após bloqueio", async () => {
    const { permission, api, unsubscribe } = setup("granted");
    api
      .mockResolvedValueOnce({ enabled: true, publicKey: "fixture" })
      .mockResolvedValueOnce({ subscribed: true })
      .mockResolvedValueOnce({ subscribed: false });
    await changePush(api as GestaoJson, "owner", true, () => true);
    vi.stubGlobal("Notification", { permission: "denied", requestPermission: permission });
    await changePush(api as GestaoJson, "owner", false, () => true);
    expect(permission).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it("isola o escopo por conta e remove somente a inscrição correspondente", async () => {
    const { api, register, unsubscribe } = setup();
    const key = { enabled: true, publicKey: "fixture" };
    api
      .mockResolvedValueOnce(key)
      .mockResolvedValueOnce({ subscribed: true })
      .mockResolvedValueOnce({ subscribed: false })
      .mockResolvedValueOnce(key)
      .mockResolvedValueOnce({ subscribed: true });
    await changePush(api as GestaoJson, "account", true, () => true);
    expect(register.mock.calls[0]?.[0]).toMatch(/^\/app\/notificacoes\/[a-f0-9]{64}\/push\.js$/);
    await changePush(api as GestaoJson, "other", false, () => true);
    expect(unsubscribe).not.toHaveBeenCalled();
    await changePush(api as GestaoJson, "account", false, () => true);
    expect(unsubscribe).toHaveBeenCalledOnce();
    const first = api.mock.calls[1]?.[1] as { installationId: string };
    expect(api.mock.calls[2]?.[1]).toEqual({
      confirmed: true,
      installationId: first.installationId,
    });
    await changePush(api as GestaoJson, "other", true, () => true);
    expect(register.mock.calls[1]?.[0]).not.toBe(register.mock.calls[0]?.[0]);
    expect(api.mock.calls[4]?.[1]).not.toMatchObject({ installationId: first.installationId });
  });
});
