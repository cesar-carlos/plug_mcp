import type {
  GestaoSqlEffect,
  GestaoSqlOperationState,
  GestaoSqlPolicy,
  GestaoSqlPublication,
} from "../persona-v2/gestao/sql.js";

export interface GestaoSqlSession {
  readonly subjectId: string;
  readonly kind: "client";
  readonly credentialFingerprint: string;
  readonly credentialVersion: number;
}

export interface GestaoSqlHubCommandResult {
  readonly httpStatus: 200 | 202 | 404 | 503;
  readonly hubAvailable: boolean;
  readonly agentReachable: boolean;
  readonly outcomeUnknown: boolean;
  readonly envelope: unknown;
}

export interface GestaoSqlSchemaPage {
  readonly resources: readonly string[];
}

export interface GestaoSqlExecuteOutcome {
  readonly rows: number;
  readonly truncated: boolean;
  readonly executionId: string;
  readonly outcomeUnknown: boolean;
}

export interface GestaoSqlOperationRecord {
  readonly agentId: string;
  readonly approvalId: string;
  readonly operationId: string;
  readonly fingerprint: string;
  readonly consumerId: string;
  readonly sourceId: string;
  readonly state: GestaoSqlOperationState;
  readonly rollbackConfirmed: boolean;
  readonly consumed: boolean;
}

export interface GestaoSqlHubPort {
  resolveSession(accessToken: string): Promise<GestaoSqlSession | null>;
  publication(publicationId: string): Promise<GestaoSqlPublication | null>;
  policy(sourceId: string): Promise<GestaoSqlPolicy | null>;
  describeSchema(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
  }): Promise<GestaoSqlSchemaPage>;
  executePublished(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly publicationId: string;
    readonly params: Readonly<Record<string, unknown>>;
  }): Promise<GestaoSqlExecuteOutcome>;
  executePublishedBatch(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly items: readonly { readonly publicationId: string }[];
  }): Promise<GestaoSqlHubCommandResult>;
  cancelQuery(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly executionId: string;
    readonly credentialFingerprint: string;
  }): Promise<GestaoSqlHubCommandResult>;
  /** Claim the exact current Client approval atomically before dispatch. */
  operationExecute(input: {
    readonly approvalId: string;
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationRecord>;
  operationGet(input: {
    readonly accessToken: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationRecord | null>;
  operationCancel(input: {
    readonly accessToken: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationRecord>;
}

export type { GestaoSqlEffect, GestaoSqlPolicy, GestaoSqlPublication };
