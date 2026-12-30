export const loginProfiles = ["client", "management"] as const;
export type LoginProfile = (typeof loginProfiles)[number];

export const actorKinds = ["client", "user"] as const;
export type ActorKind = (typeof actorKinds)[number];

export const accountRoles = ["owner", "additional"] as const;
export type AccountRole = (typeof accountRoles)[number];

export const actorStatuses = ["active", "pending", "blocked", "rejected", "unknown"] as const;
export type ActorStatus = (typeof actorStatuses)[number];

export const managementRoles = ["owner", "admin", "none"] as const;
export type ManagementRole = (typeof managementRoles)[number];

export const requestStatuses = [
  "none",
  "pending",
  "approved",
  "rejected",
  "expired",
  "revoked",
  "unknown",
  "forbidden",
] as const;
export type RequestStatus = (typeof requestStatuses)[number];

export const requestOutcomes = [
  "recorded",
  "debounced",
  "reopened",
  "already_approved",
  "conflict",
  "forbidden_isolated",
  "unknown",
  "incomplete",
] as const;
export type RequestOutcome = (typeof requestOutcomes)[number];

export const clientActions = [
  "resolve_account",
  "request",
  "follow",
  "resend_notice",
  "configure_source",
  "reopen",
  "stop",
  "check_attempt",
  "none",
] as const;
export type ClientPermittedAction = (typeof clientActions)[number];

export const ownerActions = ["approve", "reject", "check_attempt", "stop", "none"] as const;
export type OwnerPermittedAction = (typeof ownerActions)[number];

export const closedFailureCodes = [
  "AUTHENTICATION_REQUIRED",
  "AUTHORIZATION_DENIED",
  "VALIDATION_ERROR",
  "REVISION_CONFLICT",
  "RATE_LIMITED",
  "UNAVAILABLE",
  "GESTAO_UNAVAILABLE",
  "RESPONSE_UNCONFIRMED",
  "ADMIN_SESSION_EXPIRED",
  "GESTAO_SESSION_EXPIRED",
  "ROLE_LOST",
  "REFRESH_CONSUMED",
  "CSRF_REJECTED",
  "PAGE_INCOMPLETE",
] as const;
export type ClosedFailureCode = (typeof closedFailureCodes)[number];

export interface SessionActor {
  readonly kind: ActorKind;
  readonly id: string;
  readonly displayName: string;
  readonly emailMasked: string;
  readonly status: ActorStatus;
  readonly role: ManagementRole;
}

export interface SessionAccount {
  readonly clientId?: string;
  readonly accountRef: string;
  readonly displayName: string;
  readonly role: AccountRole;
  readonly status: ActorStatus;
}

export interface GestaoSession {
  readonly managementAvailable?: boolean;
  readonly capabilities?: readonly string[];
  readonly profile: LoginProfile;
  readonly actor: SessionActor;
  readonly ownerAccount: SessionAccount | null;
  readonly additionalAccounts: readonly SessionAccount[];
  readonly actingAccountRef: string | null;
  readonly csrfToken: string;
  readonly expiresAt: string;
}

export interface LogoutResult {
  readonly localEnded: true;
  readonly remoteRevoked: boolean;
}

export interface AgentSummary {
  readonly agentId: string;
  readonly displayName: string;
  readonly catalogActive: boolean;
  readonly accessStatus: RequestStatus;
  readonly connectedObserved: boolean;
}

export interface AccessRequest {
  readonly requestId: string;
  readonly publicRoundRef: string;
  readonly revision: number;
  readonly accountRef: string;
  readonly accountName: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly status: RequestStatus;
  readonly deadlineAt: string | null;
  readonly resendAfter: string | null;
  readonly canReopen?: boolean;
  readonly currentAccess: boolean;
  readonly outcome: RequestOutcome | null;
}

export interface RequestFilters {
  readonly cursor?: string;
  readonly requestId?: string;
  readonly status: RequestStatus | "";
  readonly agentId: string;
  readonly accountRef: string;
  readonly query: string;
}

export interface RequestPage {
  readonly pageVerified?: boolean;
  readonly total?: number;
  readonly items: readonly AccessRequest[];
  readonly complete: boolean;
  readonly nextCursor: string | null;
  readonly filters: RequestFilters;
}

export interface AccessAttempt {
  readonly attemptId: string;
  readonly accountRef: string;
  readonly agentId: string;
  readonly action: "request" | "resend" | "reopen" | "approve" | "reject";
  readonly requestId: string | null;
  readonly expectedRevision: number | null;
  readonly status: "pending" | "confirmed" | "conflict" | "unknown";
  readonly nextAction: ClientPermittedAction | OwnerPermittedAction | "debounced";
  readonly supportId: string | null;
}

export interface RequestIntent {
  readonly expectedStatus?: RequestStatus;
  readonly attemptId: string;
  readonly accountRef: string;
  readonly agentId: string;
  readonly action: "request" | "resend" | "reopen";
  readonly requestId: string | null;
  readonly expectedRevision: number | null;
}

export interface DecisionIntent {
  readonly review?: string;
  readonly attemptId: string;
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly decision: "approve" | "reject";
}

export interface PublicAccessReview {
  readonly handle: string;
  readonly roundRef: string;
  readonly revision: number;
  readonly accountName: string;
  readonly agentName: string;
  readonly status: RequestStatus;
  readonly deadlineAt: string | null;
  readonly ownerMustAuthenticate: boolean;
}

export interface ObservedPairState {
  readonly accountStatus: ActorStatus;
  readonly hasRequest: boolean;
  readonly status: RequestStatus;
  readonly currentAccess: boolean;
  readonly outcome: RequestOutcome | null;
  readonly resendAllowed: boolean;
  readonly reopenAllowed: boolean;
  readonly pageComplete: boolean;
  readonly ownerCurrent: boolean;
  readonly responseLost: boolean;
  readonly filtersActive: boolean;
}

export interface GestaoPort {
  login(profile: LoginProfile, email: string, password: string): Promise<GestaoSession>;
  readSession(profile: LoginProfile): Promise<GestaoSession>;
  logout(profile: LoginProfile): Promise<LogoutResult>;
  listAccounts(): Promise<readonly SessionAccount[]>;
  authenticateAdditionalAccount(
    email: string,
    password: string,
  ): Promise<SessionAccount | undefined>;
  listAgents(accountRef: string): Promise<readonly AgentSummary[]>;
  listClientRequests(accountRef: string, filters: RequestFilters): Promise<RequestPage>;
  submitRequest(intent: RequestIntent): Promise<AccessAttempt>;
  listInbox(filters: RequestFilters): Promise<RequestPage>;
  decide(intent: DecisionIntent): Promise<AccessAttempt>;
  readAttempt(
    profile: LoginProfile,
    attemptId: string,
    accountRef: string | null,
  ): Promise<AccessAttempt>;
  reviewPublicLink(code: string): Promise<PublicAccessReview>;
  decidePublicLink(handle: string, intent: DecisionIntent): Promise<AccessAttempt>;
}
