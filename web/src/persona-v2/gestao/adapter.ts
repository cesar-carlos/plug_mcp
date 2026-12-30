import { ConsoleRequestError } from "../model";
import { GESTAO_CONTRACT_EXAMPLES } from "./contracts";
import { emptyRequestFilters } from "./next-action";
import type {
  AccessAttempt,
  AccessRequest,
  AgentSummary,
  ClosedFailureCode,
  GestaoPort,
  GestaoSession,
  LoginProfile,
  LogoutResult,
  PublicAccessReview,
  RequestFilters,
  RequestPage,
  SessionAccount,
} from "./types";

export type GestaoJson = <T>(url: string, body?: unknown) => Promise<T>;

const UNAVAILABLE_STATUSES = new Set([404, 501, 503]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function mapTransportError(cause: unknown): never {
  if (cause instanceof ConsoleRequestError) {
    if (
      cause.code === "CSRF_REJECTED" ||
      cause.message.toLocaleLowerCase("pt-BR").includes("csrf")
    ) {
      throw new ConsoleRequestError(
        GESTAO_CONTRACT_EXAMPLES.csrfRejected.message,
        "CSRF_REJECTED",
        403,
      );
    }
    if (cause.code === "GESTAO_OUTCOME_UNKNOWN" || cause.code === "RESPONSE_UNCONFIRMED")
      throw new ConsoleRequestError(
        "Resultado incerto. Consulte o pedido antes de continuar.",
        "RESPONSE_UNCONFIRMED",
        cause.status,
      );
    if (cause.code === "GESTAO_VERSION_CONFLICT")
      throw new ConsoleRequestError(
        "O pedido foi alterado ou atingiu o limite de tentativas. Atualize a lista.",
        cause.code,
        cause.status,
      );
    if (cause.code === "GESTAO_VALIDATION")
      throw new ConsoleRequestError(
        "Confira o identificador e os dados da solicitação.",
        cause.code,
        cause.status,
      );
    if (UNAVAILABLE_STATUSES.has(cause.status) || cause.code === "UI_FIXTURE_API_NOT_MOCKED") {
      throw new ConsoleRequestError(
        "Este serviço de gestão ainda não está disponível neste servidor. A função foi oculta ou recusada sem ampliar concessões.",
        "GESTAO_UNAVAILABLE",
        cause.status || 503,
      );
    }
    throw cause;
  }
  throw cause;
}

async function call<T>(json: GestaoJson, url: string, body?: unknown): Promise<T> {
  try {
    return await json<T>(url, body);
  } catch (cause) {
    mapTransportError(cause);
  }
}

function readSession(value: unknown, fallbackProfile: LoginProfile): GestaoSession {
  const record = asRecord(value);
  const actor = asRecord(record?.actor);
  const owner = asRecord(record?.ownerAccount);
  const additional = Array.isArray(record?.additionalAccounts)
    ? record.additionalAccounts.flatMap((item): SessionAccount[] => {
        const account = readAccount(item);
        return account ? [account] : [];
      })
    : [];
  const kind = actor?.kind === "user" ? "user" : "client";
  const role =
    actor?.role === "admin" && kind === "user" && record?.admin === true
      ? "admin"
      : actor?.role === "owner"
        ? "owner"
        : "none";
  const status =
    actor?.status === "pending" ||
    actor?.status === "blocked" ||
    actor?.status === "rejected" ||
    actor?.status === "active"
      ? actor.status
      : fallbackProfile === "client" && actor?.status === undefined
        ? "active"
        : "unknown";
  return {
    managementAvailable:
      record?.profile === "gestao" ||
      record?.profile === "management" ||
      record?.profile === "client" ||
      record?.profile === "cliente",
    capabilities: Array.isArray(record?.capabilities)
      ? record.capabilities.filter(
          (key): key is string => typeof key === "string" && /^F(0[1-9]|10)$/.test(key),
        )
      : [],
    profile:
      record?.profile === "gestao" || record?.profile === "management"
        ? "management"
        : fallbackProfile,
    actor: {
      kind,
      id: asString(actor?.id) ?? "",
      displayName: asString(actor?.displayName) ?? asString(actor?.emailMasked) ?? "",
      emailMasked: asString(actor?.emailMasked) ?? "",
      status,
      role,
    },
    ownerAccount: owner ? (readAccount(owner) ?? null) : null,
    additionalAccounts: additional,
    actingAccountRef: asString(record?.actingAccountRef) ?? null,
    csrfToken: asString(record?.csrfToken) ?? "",
    expiresAt: asString(record?.expiresAt) ?? "",
  };
}

function readAccount(value: unknown): SessionAccount | undefined {
  const record = asRecord(value);
  const accountRef = asString(record?.accountRef);
  if (!accountRef) {
    return undefined;
  }
  return {
    accountRef,
    clientId: asString(record?.clientId),
    displayName: asString(record?.displayName) ?? asString(record?.clientId) ?? accountRef,
    role: record?.role === "owner" ? "owner" : "additional",
    status:
      record?.status === "active" || (record?.status === undefined && record?.active === true)
        ? "active"
        : "unknown",
  };
}

function readAgent(value: unknown): AgentSummary | undefined {
  const record = asRecord(value);
  const agentId = asString(record?.agentId);
  if (!agentId) {
    return undefined;
  }
  return {
    agentId,
    displayName: asString(record?.displayName) ?? agentId,
    catalogActive: record?.catalogActive === true,
    accessStatus:
      record?.accessStatus === "pending" ||
      record?.accessStatus === "approved" ||
      record?.accessStatus === "rejected"
        ? record.accessStatus
        : "none",
    connectedObserved: record?.connectedObserved === true,
  };
}

function readRequest(value: unknown): AccessRequest | undefined {
  const record = asRecord(value);
  const requestId = asString(record?.requestId);
  const accountRef = asString(record?.accountRef);
  const agentId = asString(record?.agentId);
  if (!requestId || !accountRef || !agentId) {
    return undefined;
  }
  return {
    requestId,
    publicRoundRef: asString(record?.publicRoundRef) ?? requestId,
    revision: typeof record?.revision === "number" ? record.revision : 0,
    accountRef,
    accountName: asString(record?.accountName) ?? accountRef,
    agentId,
    agentName: asString(record?.agentName) ?? agentId,
    status:
      record?.status === "pending" ||
      record?.status === "approved" ||
      record?.status === "rejected" ||
      record?.status === "expired" ||
      record?.status === "revoked" ||
      record?.status === "forbidden" ||
      record?.status === "unknown"
        ? record.status
        : "none",
    deadlineAt: asString(record?.deadlineAt) ?? null,
    resendAfter: asString(record?.resendAfter) ?? null,
    currentAccess: record?.currentAccess === true,
    canReopen: record?.currentAccess === false && record.canReopen === true,
    outcome:
      record?.outcome === "debounced" ||
      record?.outcome === "reopened" ||
      record?.outcome === "already_approved" ||
      record?.outcome === "conflict" ||
      record?.outcome === "forbidden_isolated" ||
      record?.outcome === "unknown" ||
      record?.outcome === "incomplete" ||
      record?.outcome === "recorded"
        ? record.outcome
        : null,
  };
}

export function readPage(value: unknown, filters: RequestFilters): RequestPage {
  const record = asRecord(value);
  const items = Array.isArray(record?.items)
    ? record.items.flatMap((item): AccessRequest[] => {
        const request = readRequest(item);
        return request ? [request] : [];
      })
    : [];
  const valid =
    Array.isArray(record?.items) &&
    items.length === record.items.length &&
    new Set(items.map((item) => item.requestId)).size === items.length &&
    items.every(
      (item) =>
        Number.isSafeInteger(item.revision) &&
        item.revision > 0 &&
        (!filters.accountRef || item.accountRef === filters.accountRef) &&
        (!filters.requestId || filters.requestId === item.requestId) &&
        (!filters.status || filters.status === item.status) &&
        (!filters.agentId || item.agentId === filters.agentId),
    );
  const nextCursor = asString(record?.nextCursor) ?? null;
  return {
    items,
    complete: valid && record?.complete === true && !nextCursor,
    total:
      valid &&
      typeof record?.total === "number" &&
      Number.isSafeInteger(record.total) &&
      record.total >= items.length
        ? record.total
        : undefined,
    pageVerified:
      valid &&
      record?.pageVerified === true &&
      (record.complete === true
        ? !nextCursor
        : record.complete === false &&
          items.length > 0 &&
          nextCursor === String(Number(filters.cursor ?? 1) + 1)),
    nextCursor,
    filters,
  };
}

function readAttempt(value: unknown, fallback: Partial<AccessAttempt>): AccessAttempt {
  const record = asRecord(value);
  return {
    attemptId: asString(record?.attemptId) ?? fallback.attemptId ?? "",
    accountRef: asString(record?.accountRef) ?? fallback.accountRef ?? "",
    agentId: asString(record?.agentId) ?? fallback.agentId ?? "",
    action:
      record?.action === "resend" ||
      record?.action === "reopen" ||
      record?.action === "approve" ||
      record?.action === "reject"
        ? record.action
        : "request",
    requestId: asString(record?.requestId) ?? fallback.requestId ?? null,
    expectedRevision:
      typeof record?.expectedRevision === "number"
        ? record.expectedRevision
        : (fallback.expectedRevision ?? null),
    status:
      record?.status === "confirmed" ||
      record?.status === "conflict" ||
      record?.status === "unknown"
        ? record.status
        : "pending",
    nextAction:
      record?.nextAction === "debounced" ||
      record?.nextAction === "follow" ||
      record?.nextAction === "check_attempt" ||
      record?.nextAction === "stop" ||
      record?.nextAction === "approve" ||
      record?.nextAction === "reject"
        ? record.nextAction
        : "check_attempt",
    supportId: asString(record?.supportId) ?? null,
  };
}

function query(filters: RequestFilters): string {
  const params = new URLSearchParams();
  if (filters.cursor) params.set("cursor", filters.cursor);
  if (filters.requestId) params.set("requestId", filters.requestId);
  if (filters.status) {
    params.set("status", filters.status);
  }
  if (filters.agentId) {
    params.set("agentId", filters.agentId);
  }
  if (filters.query.trim()) {
    params.set("q", filters.query.trim());
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

export function createHttpGestaoPort(json: GestaoJson): GestaoPort {
  return {
    async login(profile, email, password) {
      const path = profile === "management" ? "/api/gestao/login" : "/api/admin/login";
      const session = await call<unknown>(json, path, { email, password });
      const parsed = readSession(session, profile);
      if (!parsed.csrfToken) {
        const legacy = asRecord(session);
        return {
          ...parsed,
          csrfToken: asString(legacy?.csrfToken) ?? "",
          expiresAt: asString(legacy?.expiresAt) ?? parsed.expiresAt,
        };
      }
      return parsed;
    },
    async readSession(profile) {
      const path = profile === "management" ? "/api/gestao/sessao" : "/api/admin/sessao";
      return readSession(await call<unknown>(json, path), profile);
    },
    async logout(profile) {
      const path = profile === "management" ? "/api/gestao/logout" : "/api/admin/logout";
      try {
        const response = await call<unknown>(json, path, {});
        return {
          localEnded: true,
          remoteRevoked: asRecord(response)?.remote !== "unconfirmed",
        } satisfies LogoutResult;
      } catch (cause) {
        if (cause instanceof ConsoleRequestError && cause.code === "RESPONSE_UNCONFIRMED") {
          return { localEnded: true, remoteRevoked: false };
        }
        throw cause;
      }
    },
    async listAccounts() {
      const payload = await call<{ contas?: unknown; ownerClientId?: string }>(
        json,
        "/api/admin/contas",
      );
      const list = Array.isArray(payload.contas) ? payload.contas : [];
      const ownerId = asString(payload.ownerClientId);
      const accounts = list.flatMap((item) => {
        const account = readAccount(item);
        return account ? [account] : [];
      });
      if (ownerId)
        accounts.unshift({
          clientId: ownerId,
          accountRef: ownerId,
          displayName: "Conta principal",
          role: "owner",
          status: "active",
        });
      return accounts;
    },
    async authenticateAdditionalAccount(email, password) {
      const response = await call<unknown>(json, "/api/admin/contas/autenticar", {
        email,
        password,
      });
      // A resposta agregada exige seleção explícita, inclusive quando o titular se reautentica.
      if (Array.isArray(asRecord(response)?.contas)) return undefined;
      const account = readAccount(response);
      if (!account) {
        throw new ConsoleRequestError(
          "A conta adicional não foi confirmada. O responsável da sessão permanece o mesmo.",
          "VALIDATION_ERROR",
          400,
        );
      }
      return account;
    },
    async listAgents(accountRef) {
      const payload = await call<{ agentes?: unknown }>(
        json,
        `/api/admin/contas/${encodeURIComponent(accountRef)}/agentes`,
      );
      const list = Array.isArray(payload.agentes) ? payload.agentes : [];
      return list.flatMap((item) => {
        const agent = readAgent(item);
        return agent ? [agent] : [];
      });
    },
    async listClientRequests(accountRef, filters) {
      return readPage(
        await call<unknown>(
          json,
          `/api/admin/contas/${encodeURIComponent(accountRef)}/pedidos${query(filters)}`,
        ),
        { ...filters, accountRef },
      );
    },
    async submitRequest(intent) {
      const path =
        intent.action === "request"
          ? `/api/admin/contas/${encodeURIComponent(intent.accountRef)}/pedidos`
          : `/api/admin/contas/${encodeURIComponent(intent.accountRef)}/pedidos/${encodeURIComponent(intent.requestId ?? "")}/reenviar`;
      return readAttempt(await call<unknown>(json, path, intent), intent);
    },
    async listInbox(filters) {
      return readPage(await call<unknown>(json, `/api/gestao/pedidos${query(filters)}`), filters);
    },
    async decide(intent) {
      return readAttempt(
        await call<unknown>(
          json,
          `/api/gestao/pedidos/${encodeURIComponent(intent.requestId)}/decisao`,
          intent,
        ),
        intent,
      );
    },
    async readAttempt(profile, attemptId, accountRef) {
      const path =
        profile === "management"
          ? `/api/gestao/tentativas/${encodeURIComponent(attemptId)}`
          : `/api/admin/contas/${encodeURIComponent(accountRef ?? "")}/tentativas/${encodeURIComponent(attemptId)}`;
      return readAttempt(await call<unknown>(json, path), {
        attemptId,
        accountRef: accountRef ?? "",
      });
    },
    async reviewPublicLink(code) {
      const payload = asRecord(
        await call<unknown>(json, `/api/gestao/revisao-acesso?codigo=${encodeURIComponent(code)}`),
      );
      const handle = asString(payload?.handle);
      if (!handle) {
        throw new ConsoleRequestError(
          "Não foi possível abrir a revisão. O link não executa decisão.",
          "VALIDATION_ERROR",
          400,
        );
      }
      return {
        handle,
        roundRef: asString(payload?.roundRef) ?? "",
        revision: typeof payload?.revision === "number" ? payload.revision : 0,
        accountName: asString(payload?.accountName) ?? "",
        agentName: asString(payload?.agentName) ?? "",
        status: payload?.status === "pending" ? "pending" : "unknown",
        deadlineAt: asString(payload?.deadlineAt) ?? null,
        ownerMustAuthenticate: payload?.ownerMustAuthenticate !== false,
      } satisfies PublicAccessReview;
    },
    async decidePublicLink(handle, intent) {
      return readAttempt(
        await call<unknown>(json, "/api/gestao/revisao-acesso/decisao", { handle, ...intent }),
        intent,
      );
    },
  };
}

export function createFixtureGestaoPort(
  seed: typeof GESTAO_CONTRACT_EXAMPLES = GESTAO_CONTRACT_EXAMPLES,
): GestaoPort {
  const attempts = new Map<string, AccessAttempt>([
    [seed.pendingAttempt.attemptId, seed.pendingAttempt],
    [seed.unknownAttempt.attemptId, seed.unknownAttempt],
    [seed.confirmedAttempt.attemptId, seed.confirmedAttempt],
    [seed.conflictAttempt.attemptId, seed.conflictAttempt],
  ]);
  let additional = [...seed.clientWithAdditionalSession.additionalAccounts];
  let inbox: AccessRequest[] = [{ ...seed.pendingRequest }];
  return {
    login(profile) {
      return Promise.resolve(
        profile === "management"
          ? { ...seed.userWithoutPersona }
          : { ...seed.clientWithAdditionalSession },
      );
    },
    readSession(profile) {
      return Promise.resolve(
        profile === "management"
          ? { ...seed.userWithoutPersona }
          : { ...seed.clientWithAdditionalSession },
      );
    },
    logout() {
      return Promise.resolve({ localEnded: true as const, remoteRevoked: true });
    },
    listAccounts() {
      const owner = seed.clientWithAdditionalSession.ownerAccount;
      return Promise.resolve(owner ? [owner, ...additional] : additional);
    },
    authenticateAdditionalAccount() {
      additional = [seed.additionalAccount];
      return Promise.resolve(seed.additionalAccount);
    },
    listAgents() {
      return Promise.resolve([...seed.agents]);
    },
    listClientRequests(_accountRef, filters) {
      if (filters.query === "incomplete") {
        return Promise.resolve({ ...seed.incompletePage, filters });
      }
      const items = [
        seed.pendingRequest,
        seed.approvedWithoutAccess,
        seed.forbiddenIsolated,
      ].filter(
        (item) =>
          (!filters.status || item.status === filters.status) &&
          (!filters.agentId || item.agentId === filters.agentId),
      );
      return Promise.resolve({ items, complete: true, nextCursor: null, filters });
    },
    submitRequest(intent) {
      const existing = attempts.get(intent.attemptId);
      if (existing) {
        return Promise.resolve(existing);
      }
      const created: AccessAttempt = {
        ...seed.confirmedAttempt,
        attemptId: intent.attemptId,
        accountRef: intent.accountRef,
        agentId: intent.agentId,
        action: intent.action,
        requestId: intent.requestId,
        expectedRevision: intent.expectedRevision,
      };
      attempts.set(intent.attemptId, created);
      return Promise.resolve(created);
    },
    listInbox(filters) {
      const items = inbox.filter(
        (item) =>
          (!filters.status || item.status === filters.status) &&
          (!filters.agentId || item.agentId === filters.agentId) &&
          (!filters.query.trim() ||
            item.accountName
              .toLocaleLowerCase("pt-BR")
              .includes(filters.query.toLocaleLowerCase("pt-BR"))),
      );
      return Promise.resolve({ items, complete: true, nextCursor: null, filters });
    },
    decide(intent) {
      const existing = attempts.get(intent.attemptId);
      if (existing) {
        return Promise.resolve(existing);
      }
      inbox = inbox.map((item) =>
        item.requestId === intent.requestId
          ? {
              ...item,
              status: intent.decision === "approve" ? "approved" : "rejected",
              revision: item.revision + 1,
            }
          : item,
      );
      const created: AccessAttempt = {
        attemptId: intent.attemptId,
        accountRef: seed.pendingRequest.accountRef,
        agentId: seed.pendingRequest.agentId,
        action: intent.decision,
        requestId: intent.requestId,
        expectedRevision: intent.expectedRevision,
        status: "confirmed",
        nextAction: "none",
        supportId: seed.confirmedAttempt.supportId,
      };
      attempts.set(intent.attemptId, created);
      return Promise.resolve(created);
    },
    readAttempt(_profile, attemptId) {
      const found = attempts.get(attemptId);
      if (!found) {
        return Promise.reject(
          new ConsoleRequestError(
            "Não foi possível confirmar o resultado desta tentativa. Consulte o pedido pela conta.",
            "RESPONSE_UNCONFIRMED" satisfies ClosedFailureCode,
            0,
          ),
        );
      }
      return Promise.resolve(found);
    },
    reviewPublicLink() {
      return Promise.resolve({ ...seed.publicReview });
    },
    decidePublicLink(handle, intent) {
      if (handle !== seed.publicReview.handle) {
        return Promise.reject(
          new ConsoleRequestError(
            "A revisão não corresponde à rodada vigente.",
            "REVISION_CONFLICT",
            409,
          ),
        );
      }
      return this.decide(intent);
    },
  };
}

export function defaultRequestFilters(accountRef = ""): RequestFilters {
  return { ...emptyRequestFilters, accountRef };
}
