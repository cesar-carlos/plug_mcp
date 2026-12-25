import type { GestaoJson } from "./adapter";

async function digest(value: string): Promise<string> {
  const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(result), (n) => n.toString(16).padStart(2, "0")).join("");
}

// Scope and installation ID are specific to this account and this subscription.
// The browser stores the subscription. No app storage, endpoint or key in the URL.
async function installationId(account: string, endpoint: string) {
  const h = await digest(JSON.stringify([account, endpoint]));
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "8" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}

export function supportsPush() {
  return (
    window.isSecureContext &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

async function active(worker: ServiceWorkerRegistration) {
  const candidate = worker.installing ?? worker.waiting;
  if (worker.active) return;
  if (!candidate) throw new Error();
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => finish(false), 10000);
    const changed = () => {
      if (candidate.state === "activated" || candidate.state === "redundant")
        finish(candidate.state === "activated");
    };
    function finish(ok: boolean) {
      window.clearTimeout(timer);
      candidate?.removeEventListener("statechange", changed);
      if (ok) resolve();
      else reject(new Error());
    }
    candidate.addEventListener("statechange", changed);
    changed();
  });
}

export async function changePush(
  api: GestaoJson,
  account: string,
  enable: boolean,
  current: () => boolean,
) {
  const check = () => {
    if (!current() || !navigator.onLine) throw new Error();
  };
  check();
  if (!account || !supportsPush()) throw new Error();
  if (enable) {
    const permission = Notification.permission;
    if (permission === "denied") return "Notificações bloqueadas pelo navegador.";
    const decision = permission === "default" ? await Notification.requestPermission() : permission;
    if (decision !== "granted") return "Permissão de notificações recusada.";
  }
  const scope = "/app/notificacoes/" + (await digest(account)) + "/";
  const path = "/api/admin/dispositivos/";
  check();
  if (!enable) {
    const registration = await navigator.serviceWorker.getRegistration(scope);
    if (registration?.scope !== new URL(scope, location.origin).href)
      return "Nenhuma inscrição neste navegador para a conta.";
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return "Nenhuma inscrição neste navegador para a conta.";
    const id = await installationId(account, subscription.endpoint);
    check();
    const response = await api<{ subscribed: boolean }>(path + "cancelar", {
      installationId: id,
      confirmed: true,
    });
    if (response.subscribed !== false) throw new Error();
    if (!(await subscription.unsubscribe()))
      return "Inscrição removida do servidor. Confira a permissão no navegador.";
    await registration.unregister();
    return "Inscrição removida deste navegador.";
  }
  const key = await api<{ enabled: boolean; publicKey: string | null }>(path + "push-key");
  if (!key.enabled || !key.publicKey) return "Notificações indisponíveis no servidor.";
  check();
  const registration = await navigator.serviceWorker.register(scope + "push.js", { scope });
  await active(registration);
  check();
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key.publicKey,
  });
  const id = await installationId(account, subscription.endpoint);
  check();
  const result = await api<{ subscribed: boolean }>(path + "inscrever", {
    installationId: id,
    confirmed: true,
    endpoint: subscription.endpoint,
    keys: subscription.toJSON().keys,
  });
  if (result.subscribed !== true) throw new Error();
  return "Inscrição confirmada neste navegador.";
}
