import type {
  AccessAttempt,
  AccessRequest,
  AgentSummary,
  GestaoSession,
  PublicAccessReview,
  RequestPage,
  SessionAccount,
} from "./types";

/** Exemplos congelados de contratos.md para W01 programar sem M02/M03. */
export const GESTAO_CONTRACT_EXAMPLES = {
  clientOwnerSession: {
    profile: "client",
    actor: {
      kind: "client",
      id: "client-matriz",
      displayName: "Ana Matriz",
      emailMasked: "a***@matriz.test",
      status: "active",
      role: "none",
    },
    ownerAccount: {
      accountRef: "acct-matriz",
      displayName: "Matriz",
      role: "owner",
      status: "active",
    },
    additionalAccounts: [],
    actingAccountRef: "acct-matriz",
    csrfToken: "csrf-client-owner",
    expiresAt: "2026-12-22T23:00:00.000Z",
  },
  clientWithAdditionalSession: {
    profile: "client",
    actor: {
      kind: "client",
      id: "client-matriz",
      displayName: "Ana Matriz",
      emailMasked: "a***@matriz.test",
      status: "active",
      role: "none",
    },
    ownerAccount: {
      accountRef: "acct-matriz",
      displayName: "Matriz",
      role: "owner",
      status: "active",
    },
    additionalAccounts: [
      {
        accountRef: "acct-sul",
        displayName: "Filial Sul",
        role: "additional",
        status: "active",
      },
    ],
    actingAccountRef: "acct-sul",
    csrfToken: "csrf-client-additional",
    expiresAt: "2026-12-22T23:00:00.000Z",
  },
  managementSession: {
    profile: "management",
    actor: {
      kind: "user",
      id: "user-owner",
      displayName: "Carlos Proprietário",
      emailMasked: "c***@agente.test",
      status: "active",
      role: "owner",
    },
    ownerAccount: null,
    additionalAccounts: [],
    actingAccountRef: null,
    csrfToken: "csrf-management",
    expiresAt: "2026-12-22T23:00:00.000Z",
  },
  userWithoutPersona: {
    profile: "management",
    actor: {
      kind: "user",
      id: "user-sem-client",
      displayName: "Lia User",
      emailMasked: "l***@gestao.test",
      status: "active",
      role: "owner",
    },
    ownerAccount: null,
    additionalAccounts: [],
    actingAccountRef: null,
    csrfToken: "csrf-user-only",
    expiresAt: "2026-12-22T23:00:00.000Z",
  },
  roleLost: {
    code: "ROLE_LOST",
    status: 403,
    message: "O papel atual não autoriza esta ação. Confira a conta no hub.",
  },
  refreshConsumed: {
    code: "REFRESH_CONSUMED",
    status: 401,
    message: "A renovação já foi usada. Entre novamente.",
  },
  csrfRejected: {
    code: "CSRF_REJECTED",
    status: 403,
    message: "A proteção da sessão recusou o envio. Recarregue e confirme de novo.",
  },
  additionalAccount: {
    accountRef: "acct-sul",
    displayName: "Filial Sul",
    role: "additional",
    status: "active",
  },
  agents: [
    {
      agentId: "agent-vendas",
      displayName: "Vendas",
      catalogActive: true,
      accessStatus: "pending",
      connectedObserved: true,
    },
    {
      agentId: "agent-estoque",
      displayName: "Estoque",
      catalogActive: true,
      accessStatus: "none",
      connectedObserved: false,
    },
  ],
  pendingRequest: {
    requestId: "req-sul-vendas",
    publicRoundRef: "round-sul-vendas-1",
    revision: 3,
    accountRef: "acct-sul",
    accountName: "Filial Sul",
    agentId: "agent-vendas",
    agentName: "Vendas",
    status: "pending",
    deadlineAt: "2026-12-23T18:00:00.000Z",
    resendAfter: "2026-12-22T21:00:00.000Z",
    currentAccess: false,
    outcome: null,
  },
  debouncedRequest: {
    requestId: "req-sul-vendas",
    publicRoundRef: "round-sul-vendas-1",
    revision: 3,
    accountRef: "acct-sul",
    accountName: "Filial Sul",
    agentId: "agent-vendas",
    agentName: "Vendas",
    status: "pending",
    deadlineAt: "2026-12-23T18:00:00.000Z",
    resendAfter: "2026-12-22T21:00:00.000Z",
    currentAccess: false,
    outcome: "debounced",
  },
  approvedWithoutAccess: {
    requestId: "req-norte",
    publicRoundRef: "round-norte-1",
    revision: 2,
    accountRef: "acct-norte",
    accountName: "Filial Norte",
    agentId: "agent-vendas",
    agentName: "Vendas",
    status: "approved",
    deadlineAt: null,
    resendAfter: null,
    currentAccess: false,
    outcome: "already_approved",
  },
  forbiddenIsolated: {
    requestId: "req-403",
    publicRoundRef: "round-403",
    revision: 1,
    accountRef: "acct-sul",
    accountName: "Filial Sul",
    agentId: "agent-oculto",
    agentName: "Agente indisponível",
    status: "forbidden",
    deadlineAt: null,
    resendAfter: null,
    currentAccess: false,
    outcome: "forbidden_isolated",
  },
  incompletePage: {
    items: [],
    complete: false,
    nextCursor: "cursor-next",
    filters: { status: "", agentId: "", accountRef: "acct-sul", query: "" },
  },
  clientRequestPage: {
    items: [],
    complete: true,
    nextCursor: null,
    filters: { status: "pending", agentId: "agent-vendas", accountRef: "acct-sul", query: "" },
  },
  pendingAttempt: {
    attemptId: "attempt-pending-1",
    accountRef: "acct-sul",
    agentId: "agent-vendas",
    action: "request",
    requestId: "req-sul-vendas",
    expectedRevision: 3,
    status: "pending",
    nextAction: "check_attempt",
    supportId: "11111111-1111-4111-8111-111111111111",
  },
  unknownAttempt: {
    attemptId: "attempt-lost-1",
    accountRef: "acct-sul",
    agentId: "agent-vendas",
    action: "request",
    requestId: "req-sul-vendas",
    expectedRevision: 3,
    status: "unknown",
    nextAction: "check_attempt",
    supportId: "22222222-2222-4222-8222-222222222222",
  },
  confirmedAttempt: {
    attemptId: "attempt-ok-1",
    accountRef: "acct-sul",
    agentId: "agent-vendas",
    action: "request",
    requestId: "req-sul-vendas",
    expectedRevision: 3,
    status: "confirmed",
    nextAction: "follow",
    supportId: "33333333-3333-4333-8333-333333333333",
  },
  conflictAttempt: {
    attemptId: "attempt-conflict-1",
    accountRef: "acct-sul",
    agentId: "agent-vendas",
    action: "request",
    requestId: "req-sul-vendas",
    expectedRevision: 2,
    status: "conflict",
    nextAction: "stop",
    supportId: "44444444-4444-4444-8444-444444444444",
  },
  publicReview: {
    handle: "handle-review-1",
    roundRef: "round-sul-vendas-1",
    revision: 3,
    accountName: "Filial Sul",
    agentName: "Vendas",
    status: "pending",
    deadlineAt: "2026-12-23T18:00:00.000Z",
    ownerMustAuthenticate: true,
  },
} as const satisfies {
  clientOwnerSession: GestaoSession;
  clientWithAdditionalSession: GestaoSession;
  managementSession: GestaoSession;
  userWithoutPersona: GestaoSession;
  roleLost: { code: string; status: number; message: string };
  refreshConsumed: { code: string; status: number; message: string };
  csrfRejected: { code: string; status: number; message: string };
  additionalAccount: SessionAccount;
  agents: readonly AgentSummary[];
  pendingRequest: AccessRequest;
  debouncedRequest: AccessRequest;
  approvedWithoutAccess: AccessRequest;
  forbiddenIsolated: AccessRequest;
  incompletePage: RequestPage;
  clientRequestPage: RequestPage;
  pendingAttempt: AccessAttempt;
  unknownAttempt: AccessAttempt;
  confirmedAttempt: AccessAttempt;
  conflictAttempt: AccessAttempt;
  publicReview: PublicAccessReview;
};

export const GESTAO_SENTINEL_KEYS = [
  "attemptId",
  "csrfToken",
  "password",
  "codigo",
  "code",
  "handle",
  "approvalToken",
  "registrationPollToken",
] as const;

export const W02_SOURCE_ASSISTANT_MOUNT = "gestao-source-assistant-mount";
export const W03_PERMISSIONS_UNAVAILABLE =
  "As permissões de tokens e consentimento entram na tarefa W03.";
