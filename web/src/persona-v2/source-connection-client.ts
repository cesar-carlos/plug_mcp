import { ConsoleRequestError, type Source } from "./model";
import {
  SOURCE_CONNECTION_CODES,
  SOURCE_CONNECTION_PATHS,
  hubLinkTokenPresent,
  type ConnectionSessionKind,
  type SourceAttemptRecord,
  type SourceConnectionContext,
  type SourceConnectionDraft,
  type SourceConnectionPreview,
  type SourceHolderCredentials,
  type SourcePreviewSummary,
  type SimilarSource,
} from "./source-connection";

export interface SourceVerifyRequest {
  readonly attemptId: string;
  readonly accountRef: string;
  readonly expectedClientId: string;
  readonly agentId: string;
  readonly requestId?: string;
  readonly expectedRevision?: string;
  readonly name: string;
  readonly purpose: string;
  readonly environment: string;
  readonly dialect: SourceConnectionDraft["dialect"];
  readonly email: string;
  readonly password: string;
  readonly clientToken: string;
  readonly sessionKind: ConnectionSessionKind;
  readonly continuationRef?: string;
}

export interface SourceCommitRequest {
  readonly attemptId: string;
  readonly previewRef: string;
  readonly expectedRevision: string;
  readonly confirmed: true;
}

export interface SourceConnectionClient {
  verify: (personaId: string, body: SourceVerifyRequest) => Promise<SourceAttemptRecord>;
  commit: (personaId: string, body: SourceCommitRequest) => Promise<SourceAttemptRecord>;
  readAttempt: (personaId: string, attemptId: string) => Promise<SourceAttemptRecord>;
  listAttempts: (personaId: string) => Promise<readonly SourceAttemptRecord[]>;
}

function assertNoHubLinkToken(body: object): void {
  if (hubLinkTokenPresent(body)) {
    throw new ConsoleRequestError(
      "O token do vínculo no hub não entra no cadastro da fonte.",
      "VALIDATION_ERROR",
      400,
    );
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function parseSummary(value: unknown): SourcePreviewSummary | undefined {
  const record = asRecord(value);
  const dialect = record.dialect;
  if (
    typeof record.accountLabel !== "string" ||
    typeof record.agentName !== "string" ||
    typeof record.database !== "string" ||
    (dialect !== "mssql" && dialect !== "postgres" && dialect !== "sybase") ||
    typeof record.environment !== "string" ||
    typeof record.purpose !== "string" ||
    typeof record.physicalIdentity !== "string" ||
    typeof record.clientId !== "string"
  ) {
    return undefined;
  }
  return {
    accountLabel: record.accountLabel,
    agentName: record.agentName,
    database: record.database,
    dialect,
    environment: record.environment,
    purpose: record.purpose,
    physicalIdentity: record.physicalIdentity,
    clientId: record.clientId,
  };
}

function parseSimilar(value: unknown): SimilarSource[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const items: SimilarSource[] = [];
  for (const entry of value) {
    const record = asRecord(entry);
    const summary = parseSummary({
      accountLabel: record.accountLabel,
      agentName: record.agentName ?? "",
      database: record.database,
      dialect: record.dialect,
      environment: record.environment,
      purpose: record.purpose,
      physicalIdentity: record.physicalIdentity,
      clientId: record.clientId,
    });
    if (!summary || typeof record.id !== "string" || typeof record.name !== "string") {
      continue;
    }
    const agentId = optionalString(record.agentId);
    if (!agentId) {
      continue;
    }
    items.push({
      id: record.id,
      name: record.name,
      purpose: summary.purpose,
      database: summary.database,
      dialect: summary.dialect,
      environment: summary.environment,
      agentId,
      accountLabel: summary.accountLabel,
      physicalIdentity: summary.physicalIdentity,
      clientId: summary.clientId,
    });
  }
  return items;
}

function parseFonte(value: unknown): Source | undefined {
  const record = asRecord(value);
  const dialect = record.dialect;
  if (
    typeof record.id !== "string" ||
    typeof record.name !== "string" ||
    typeof record.purpose !== "string" ||
    (dialect !== "mssql" && dialect !== "postgres" && dialect !== "sybase") ||
    typeof record.database !== "string" ||
    typeof record.environment !== "string" ||
    typeof record.agentId !== "string" ||
    typeof record.active !== "boolean" ||
    typeof record.authorizationVersion !== "number"
  ) {
    return undefined;
  }
  return {
    id: record.id,
    name: record.name,
    purpose: record.purpose,
    dialect,
    database: record.database,
    environment: record.environment,
    agentId: record.agentId,
    active: record.active,
    authorizationVersion: record.authorizationVersion,
  };
}

function parsePreview(value: unknown, attemptId: string): SourceConnectionPreview | undefined {
  const record = asRecord(value);
  const summary = parseSummary(record.summary ?? record);
  if (
    !summary ||
    typeof record.previewRef !== "string" ||
    typeof record.revision !== "string" ||
    typeof record.expiresAt !== "string"
  ) {
    return undefined;
  }
  return {
    attemptId,
    previewRef: record.previewRef,
    revision: record.revision,
    expiresAt: record.expiresAt,
    summary,
    similar: parseSimilar(record.similar),
  };
}

const ATTEMPT_STATUSES: readonly SourceAttemptRecord["status"][] = [
  "preview",
  "saved",
  "uncertain",
  "expired",
  "cancelled",
  "revoked",
  "existing",
  "wrong_account",
  "pending",
];

export function parseSourceAttempt(value: unknown): SourceAttemptRecord {
  const record = asRecord(value);
  const attemptId = optionalString(record.attemptId);
  if (!attemptId) {
    throw new ConsoleRequestError(
      "Não foi possível identificar a tentativa de cadastro.",
      "VALIDATION_ERROR",
      400,
    );
  }
  const status = ATTEMPT_STATUSES.find((item) => item === record.status) ?? "uncertain";
  const preview = parsePreview(record.preview ?? record, attemptId);
  return {
    attemptId,
    status,
    preview,
    sourceId: optionalString(record.sourceId),
    fonte: parseFonte(record.fonte),
    expectedAccountLabel: optionalString(record.expectedAccountLabel),
    authenticatedAccountLabel: optionalString(record.authenticatedAccountLabel),
  };
}

export function verifyBodyFromContext(
  context: SourceConnectionContext,
  attemptId: string,
  draft: SourceConnectionDraft,
  credentials: SourceHolderCredentials,
  sessionKind: ConnectionSessionKind,
  continuationRef?: string,
): SourceVerifyRequest {
  const body: SourceVerifyRequest = {
    attemptId,
    accountRef: context.accountRef,
    expectedClientId: context.expectedClientId,
    agentId: context.agentId,
    requestId: context.requestId,
    expectedRevision: context.requestRevision,
    name: draft.name,
    purpose: draft.purpose,
    environment: draft.environment,
    dialect: draft.dialect,
    email: credentials.email,
    password: credentials.password,
    clientToken: credentials.clientToken,
    sessionKind,
    continuationRef,
  };
  assertNoHubLinkToken(body);
  return body;
}

export function createSourceConnectionClient(
  api: <T>(url: string, body?: unknown) => Promise<T>,
): SourceConnectionClient {
  return {
    async verify(personaId, body): Promise<SourceAttemptRecord> {
      assertNoHubLinkToken(body);
      try {
        return parseSourceAttempt(await api(SOURCE_CONNECTION_PATHS.verify(personaId), body));
      } catch (cause) {
        throw mapConnectionFailure(cause, "verify");
      }
    },
    async commit(personaId, body): Promise<SourceAttemptRecord> {
      try {
        return parseSourceAttempt(await api(SOURCE_CONNECTION_PATHS.commit(personaId), body));
      } catch (cause) {
        throw mapConnectionFailure(cause, "commit");
      }
    },
    async readAttempt(personaId, attemptId): Promise<SourceAttemptRecord> {
      try {
        return parseSourceAttempt(await api(SOURCE_CONNECTION_PATHS.attempt(personaId, attemptId)));
      } catch (cause) {
        throw mapConnectionFailure(cause, "read");
      }
    },
    async listAttempts(personaId): Promise<readonly SourceAttemptRecord[]> {
      try {
        const payload = asRecord(await api(SOURCE_CONNECTION_PATHS.attempts(personaId)));
        const items = Array.isArray(payload.tentativas) ? payload.tentativas : [];
        return items.map((item) => parseSourceAttempt(item));
      } catch (cause) {
        throw mapConnectionFailure(cause, "list");
      }
    },
  };
}

function mapConnectionFailure(cause: unknown, stage: "verify" | "commit" | "read" | "list"): Error {
  if (cause instanceof ConsoleRequestError) {
    if (cause.code === SOURCE_CONNECTION_CODES.accountMismatch) {
      return cause;
    }
    if (cause.code === SOURCE_CONNECTION_CODES.revoked) {
      return cause;
    }
    if (cause.code === SOURCE_CONNECTION_CODES.existing) {
      return cause;
    }
    if (
      cause.code === SOURCE_CONNECTION_CODES.unconfirmed ||
      cause.code === "RESPONSE_UNCONFIRMED"
    ) {
      return new ConsoleRequestError(
        "Não foi possível confirmar o resultado. Use Conferir resultado antes de qualquer nova tentativa.",
        SOURCE_CONNECTION_CODES.unconfirmed,
        cause.status,
      );
    }
    return cause;
  }
  if (stage === "commit" || stage === "verify") {
    return new ConsoleRequestError(
      "Não foi possível confirmar o resultado. Use Conferir resultado antes de qualquer nova tentativa.",
      SOURCE_CONNECTION_CODES.unconfirmed,
      0,
    );
  }
  return cause instanceof Error
    ? cause
    : new Error("Não foi possível consultar a tentativa de cadastro.");
}

export function attemptFromError(
  cause: unknown,
  attemptId: string,
): SourceAttemptRecord | undefined {
  if (!(cause instanceof ConsoleRequestError)) {
    return {
      attemptId,
      status: "uncertain",
    };
  }
  if (cause.code === SOURCE_CONNECTION_CODES.accountMismatch) {
    return { attemptId, status: "wrong_account" };
  }
  if (cause.code === SOURCE_CONNECTION_CODES.revoked) {
    return { attemptId, status: "revoked" };
  }
  if (cause.code === SOURCE_CONNECTION_CODES.existing) {
    return { attemptId, status: "existing" };
  }
  if (cause.code === SOURCE_CONNECTION_CODES.pending) {
    return { attemptId, status: "pending" };
  }
  if (cause.code === SOURCE_CONNECTION_CODES.unconfirmed || cause.code === "RESPONSE_UNCONFIRMED") {
    return { attemptId, status: "uncertain" };
  }
  return undefined;
}
