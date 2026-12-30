import { onBeforeUnmount, ref, type Ref } from "vue";
import { profileSwitchRequiresLogout } from "./console-navigation";
import { sessionExpirationDelayMs, sessionWarningDelayMs } from "./console-session-timing";
import { createHttpGestaoPort } from "./gestao/adapter";
import { sessionFromLoginResponse } from "./gestao/login-session";
import type { GestaoSession, LoginProfile } from "./gestao/types";
import { ConsoleRequestError, ContextRequests, type Persona } from "./model";
import type { UncertainIssuance } from "./token-permissions";

const sessionEndedMessage =
  "Sua sessão terminou. Entre novamente. Os registros já salvos permanecem. Após entrar, confira a última ação antes de reenviar; alterações não salvas precisam ser refeitas.";

export interface ConsoleSessionWorkspace {
  personaSearch: Ref<string>;
  uncertainIssuance: Ref<Record<string, UncertainIssuance>>;
  knowledgeDirty: Ref<boolean>;
  answerDiscard: (value: boolean) => void;
  loadedPersonaId: Ref<string>;
  personas: Ref<Persona[]>;
  personaId: Ref<string>;
  personaForm: { name: string; specialty: string; instructions: string };
  clearPersona: () => void;
}

export function useConsoleSession(
  run: (action: () => Promise<void>) => Promise<void>,
  message: Ref<string>,
  requests: ContextRequests,
  knowledgeRequests: ContextRequests,
  confirmDiscard: () => Promise<boolean>,
  anyDirty: () => boolean,
  workspace: ConsoleSessionWorkspace,
): {
  logged: Ref<boolean>;
  csrf: Ref<string>;
  email: Ref<string>;
  password: Ref<string>;
  expiresSoon: Ref<boolean>;
  api: <T>(url: string, body?: unknown) => Promise<T>;
  knowledgeApi: <T>(url: string, body?: unknown) => Promise<T>;
  gestaoApi: <T>(url: string, body?: unknown) => Promise<T>;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  switchProfile: (next: LoginProfile) => Promise<void>;
  clearSession: () => void;
  profile: Ref<LoginProfile>;
  gestaoSession: Ref<GestaoSession | null>;
} {
  // As leituras de gestão pertencem à sessão e sobrevivem à seleção de outra persona.
  const managementReads = new ContextRequests();
  const logged = ref(false);
  const csrf = ref("");
  const email = ref("");
  const password = ref("");
  const expiresSoon = ref(false);
  const profile = ref<LoginProfile>("client");
  const gestaoSession = ref<GestaoSession | null>(null);
  let expiration: number | undefined;
  let warningTimer: number | undefined;

  async function sessionRequest<T>(request: Promise<T>): Promise<T> {
    try {
      return await request;
    } catch (cause) {
      if (
        cause instanceof ConsoleRequestError &&
        (cause.code === "ADMIN_SESSION_EXPIRED" || cause.code === "GESTAO_SESSION_EXPIRED")
      ) {
        clearSession();
        message.value = sessionEndedMessage;
      }
      throw cause;
    }
  }

  function adminJson<T>(client: ContextRequests, url: string, body?: unknown): Promise<T> {
    return sessionRequest(
      client.json<T>(url, {
        method: body === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf.value },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  }

  const api = <T>(url: string, body?: unknown): Promise<T> => adminJson(requests, url, body);
  const knowledgeApi = <T>(url: string, body?: unknown): Promise<T> =>
    adminJson(knowledgeRequests, url, body);
  const gestaoApi = <T>(url: string, body?: unknown): Promise<T> =>
    adminJson(body === undefined ? managementReads : requests, url, body);

  function clearSession(): void {
    workspace.personaSearch.value = "";
    workspace.uncertainIssuance.value = {};
    requests.reset();
    knowledgeRequests.reset();
    managementReads.reset();
    workspace.answerDiscard(false);
    workspace.knowledgeDirty.value = false;
    window.clearTimeout(expiration);
    window.clearTimeout(warningTimer);
    expiresSoon.value = false;
    logged.value = false;
    csrf.value = "";
    password.value = "";
    gestaoSession.value = null;
    workspace.loadedPersonaId.value = "";
    workspace.personas.value = [];
    workspace.personaId.value = "";
    workspace.clearPersona();
    Object.assign(workspace.personaForm, { name: "", specialty: "", instructions: "" });
  }

  function armExpiration(expiresAt: string): void {
    const now = Date.now();
    warningTimer = window.setTimeout(
      () => {
        expiresSoon.value = true;
      },
      sessionWarningDelayMs(expiresAt, now),
    );
    expiration = window.setTimeout(
      () => {
        clearSession();
        message.value = sessionEndedMessage;
      },
      sessionExpirationDelayMs(expiresAt, now),
    );
  }

  async function login(): Promise<void> {
    await run(async () => {
      try {
        const gestao = createHttpGestaoPort(api);
        const session = await gestao.login(profile.value, email.value, password.value);
        csrf.value = session.csrfToken;
        gestaoSession.value = sessionFromLoginResponse(session, profile.value);
        if (profile.value === "client") {
          workspace.personas.value = (
            await api<{ personas: Persona[] }>("/api/admin/personas")
          ).personas;
        } else {
          workspace.personas.value = [];
        }
        logged.value = true;
        armExpiration(session.expiresAt);
      } finally {
        password.value = "";
      }
    });
  }

  async function endSessionQuietly(): Promise<void> {
    const current = profile.value;
    try {
      await createHttpGestaoPort(api).logout(current);
    } catch {
      // A sessão local termina mesmo se a revogação remota não confirmar.
    } finally {
      clearSession();
    }
  }

  async function logout(): Promise<void> {
    if (anyDirty() && !(await confirmDiscard())) {
      return;
    }
    await run(async () => {
      const gestao = createHttpGestaoPort(api);
      try {
        const result = await gestao.logout(profile.value);
        if (!result.remoteRevoked) {
          message.value =
            "Saída local concluída, revogação remota não confirmada. Entre novamente se precisar continuar.";
        }
      } catch {
        message.value =
          "Saída local concluída, revogação remota não confirmada. Entre novamente se precisar continuar.";
      } finally {
        clearSession();
      }
    });
  }

  async function switchProfile(next: LoginProfile): Promise<void> {
    password.value = "";
    const hasSession = logged.value || csrf.value !== "" || gestaoSession.value !== null;
    if (!profileSwitchRequiresLogout(profile.value, next, hasSession)) {
      profile.value = next;
      return;
    }
    await run(async () => {
      await endSessionQuietly();
    });
    profile.value = next;
  }

  onBeforeUnmount(() => {
    managementReads.reset();
    window.clearTimeout(expiration);
    window.clearTimeout(warningTimer);
  });

  return {
    logged,
    csrf,
    email,
    password,
    expiresSoon,
    api,
    knowledgeApi,
    gestaoApi,
    login,
    logout,
    switchProfile,
    clearSession,
    profile,
    gestaoSession,
  };
}
