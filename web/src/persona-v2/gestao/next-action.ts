import type {
  AccessRequest,
  ClientPermittedAction,
  ManagementRole,
  ObservedPairState,
  OwnerPermittedAction,
  RequestFilters,
  RequestPage,
  RequestStatus,
} from "./types";

export const emptyRequestFilters = {
  status: "" as const,
  agentId: "",
  accountRef: "",
  query: "",
};

export function requestFiltersActive(filters: RequestFilters): boolean {
  return filters.status !== "" || filters.agentId !== "" || filters.query.trim() !== "";
}

export function pageIsComplete(page: RequestPage | null | undefined): boolean {
  return page?.complete === true;
}

export function pageCanAct(page: RequestPage | null | undefined): boolean {
  return pageIsComplete(page) || (page?.pageVerified === true && !!page.nextCursor);
}

export function clientPermittedAction(state: ObservedPairState): ClientPermittedAction {
  if (state.responseLost) {
    return "check_attempt";
  }
  if (!state.pageComplete) {
    return "none";
  }
  if (state.accountStatus === "pending" || state.accountStatus === "blocked") {
    return "resolve_account";
  }
  if (state.outcome === "forbidden_isolated" || state.status === "forbidden") {
    return "stop";
  }
  if (state.outcome === "conflict") {
    return "stop";
  }
  if (!state.hasRequest && state.filtersActive) {
    return "none";
  }
  if (!state.hasRequest && state.status === "none") {
    return "request";
  }
  if (state.status === "pending") {
    if (state.outcome === "debounced") {
      return "follow";
    }
    return state.resendAllowed ? "resend_notice" : "follow";
  }
  if (state.status === "approved" && state.currentAccess) {
    return "configure_source";
  }
  if (state.status === "approved" && !state.currentAccess) {
    return state.reopenAllowed ? "reopen" : "stop";
  }
  if (state.status === "rejected" || state.status === "expired" || state.status === "revoked") {
    return state.reopenAllowed ? "reopen" : "none";
  }
  if (state.status === "unknown") {
    return "stop";
  }
  return "none";
}

export function ownerPermittedAction(state: ObservedPairState): OwnerPermittedAction {
  if (state.responseLost) {
    return "check_attempt";
  }
  if (!state.pageComplete) {
    return "none";
  }
  if (!state.ownerCurrent) {
    return "stop";
  }
  if (state.status === "pending") {
    return "approve";
  }
  return "none";
}

export function requestListKind(
  page: RequestPage,
): "waiting" | "incomplete" | "empty" | "filtered" | "ready" {
  if (!pageCanAct(page)) {
    return "incomplete";
  }
  if (page.items.length > 0) {
    return "ready";
  }
  return requestFiltersActive(page.filters) ? "filtered" : "empty";
}

export function requestListMessage(kind: ReturnType<typeof requestListKind>): string {
  if (kind === "waiting") {
    return "Carregando pedidos. Aguarde a confirmação antes de repetir.";
  }
  if (kind === "incomplete") {
    return "A página está incompleta. Isso não significa ausência de pedidos. Carregue mais resultados ou recarregue a lista.";
  }
  if (kind === "empty") {
    return "Não há pedidos neste contexto.";
  }
  if (kind === "filtered") {
    return "Nenhum resultado para os filtros atuais. Limpe os filtros ou use outros critérios.";
  }
  return "";
}

export function statusLabel(status: RequestStatus): string {
  const labels: Record<RequestStatus, string> = {
    none: "Sem pedido",
    pending: "Pendente",
    approved: "Aprovado",
    rejected: "Recusado",
    expired: "Vencido",
    revoked: "Revogado",
    unknown: "Desconhecido",
    forbidden: "Sem permissão",
  };
  return labels[status];
}

export function observedFromRequest(
  request: AccessRequest | undefined,
  extras: {
    accountStatus: ObservedPairState["accountStatus"];
    pageComplete: boolean;
    resendAllowed: boolean;
    reopenAllowed: boolean;
    ownerCurrent: boolean;
    responseLost: boolean;
    filtersActive?: boolean;
  },
): ObservedPairState {
  return {
    accountStatus: extras.accountStatus,
    hasRequest: request !== undefined,
    status: request?.status ?? "none",
    currentAccess: request?.currentAccess ?? false,
    outcome: request?.outcome ?? null,
    resendAllowed: extras.resendAllowed,
    reopenAllowed: extras.reopenAllowed,
    pageComplete: extras.pageComplete,
    ownerCurrent: extras.ownerCurrent,
    responseLost: extras.responseLost,
    filtersActive: extras.filtersActive === true,
  };
}

export const managementRoleLabels: Record<ManagementRole, string> = {
  admin: "Administrador do Hub",
  owner: "Proprietário",
  none: "Papel não confirmado",
};

export function actingContextLabel(input: {
  profile: "client" | "management";
  actorName: string;
  ownerName: string | null;
  actingName: string | null;
  actingIsOwner: boolean;
}): string {
  if (input.profile === "management") {
    return input.actorName && input.actorName !== "Gestão"
      ? `Gestão do servidor · ${input.actorName}`
      : "Gestão do servidor";
  }
  if (!input.actingName || input.actingIsOwner) {
    const owner = input.ownerName !== input.actorName ? input.ownerName : null;
    return `Cliente · ${input.actorName}${owner ? ` · ${owner}` : ""}`;
  }
  return `Cliente · agindo como ${input.actingName} · responsável ${input.ownerName ?? input.actorName}`;
}

export function createAttemptId(): string {
  return crypto.randomUUID();
}
