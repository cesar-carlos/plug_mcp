import type { LoginProfile } from "./gestao/types";

const OPEN_WITHOUT_PERSONA: readonly string[] = [
  "personas",
  "catalog",
  "accounts",
  "agents",
  "gestao-profile",
  "tokens",
];
const OPEN_WHILE_SUSPENDED: readonly string[] = ["personas", "catalog", "overview", "history"];
const MANAGEMENT_AREAS: readonly string[] = ["inbox", "tokens", "gestao-profile"];
const PUBLIC_ROUTES: readonly string[] = ["public-review"];

export async function readManagementAvailability(): Promise<{
  available: boolean;
  ownerTokens: boolean;
  ownerReadOnly?: boolean;
  ownerPrepareDecision?: boolean;
  ownerOAuth?: boolean;
  personaAccounts?: boolean;
}> {
  try {
    const response = await fetch("/api/gestao/disponibilidade", {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    const value: unknown = response.ok ? await response.json() : undefined;
    if (
      typeof value === "object" &&
      value !== null &&
      "available" in value &&
      value.available === true
    ) {
      return {
        available: true,
        ...("ownerPrepareDecision" in value && value.ownerPrepareDecision === true
          ? { ownerPrepareDecision: true }
          : {}),
        ...("ownerOAuth" in value && value.ownerOAuth === true ? { ownerOAuth: true } : {}),
        ...("personaAccounts" in value && value.personaAccounts === true
          ? { personaAccounts: true }
          : {}),
        ownerTokens: "ownerTokens" in value && value.ownerTokens === true,
        ...("ownerReadOnly" in value && value.ownerReadOnly === true
          ? { ownerReadOnly: true }
          : {}),
      };
    }
  } catch {
    // Login Client continua disponível quando a sondagem falha.
  }
  return { available: false, ownerTokens: false };
}

export function profileSwitchRequiresLogout(
  current: LoginProfile,
  next: LoginProfile,
  hasSession: boolean,
): boolean {
  return hasSession && current !== next;
}

export function gestaoSurfaceAfterSession(state: {
  logged: boolean;
  profile: LoginProfile;
  sessionProfile: LoginProfile | null;
}): "inbox" | "client" | "none" {
  if (!state.logged || state.sessionProfile === null) {
    return "none";
  }
  if (state.sessionProfile !== state.profile) {
    return "none";
  }
  return state.profile === "management" ? "inbox" : "client";
}

export function shouldBlockConsoleNavigation(busy: boolean, dialogOpen: boolean): boolean {
  return busy || dialogOpen;
}

export function consoleRouteAfterAreaChange(
  toName: string,
  state: {
    logged: boolean;
    personaId: string;
    personaActive: boolean | undefined;
    profile?: "client" | "management" | null;
    ownerTokens?: boolean;
    administrator?: boolean;
  },
): { name: "personas" | "overview" | "inbox" } | true {
  if (PUBLIC_ROUTES.includes(toName)) {
    return true;
  }
  if (state.logged && state.profile === "management") {
    if (toName === "gestao-global") return state.administrator ? true : { name: "inbox" };
    if (toName === "tokens" && !state.ownerTokens) return { name: "inbox" };
    return MANAGEMENT_AREAS.includes(toName) ? true : { name: "inbox" };
  }
  if (state.logged && toName === "gestao-global") return { name: "personas" };
  if (state.logged && !state.personaId && !OPEN_WITHOUT_PERSONA.includes(toName)) {
    return { name: "personas" };
  }
  if (state.personaActive === false && !OPEN_WHILE_SUSPENDED.includes(toName)) {
    return { name: "overview" };
  }
  return true;
}
