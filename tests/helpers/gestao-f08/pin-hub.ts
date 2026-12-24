import { createHash, randomBytes, randomUUID } from "node:crypto";
import type {
  GestaoSqlExecuteOutcome,
  GestaoSqlHubCommandResult,
  GestaoSqlHubPort,
  GestaoSqlOperationRecord,
  GestaoSqlPolicy,
  GestaoSqlPublication,
  GestaoSqlSchemaPage,
  GestaoSqlSession,
} from "../../../src/domain/ports/gestao-sql.port.js";
import type { GestaoSqlOperationState } from "../../../src/domain/persona-v2/gestao/sql.js";

const opaque = (): string => randomBytes(24).toString("base64url");

const fingerprintOf = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

interface HubActor {
  readonly subjectId: string;
  readonly kind: "client";
  accessToken: string;
  credentialFingerprint: string;
  credentialVersion: number;
}

/**
 * In-memory hub for F08. Does not implement a live F04 socket, F07 actions,
 * real SQL engines, /mcp/gestao or production compose.
 */
export class GestaoF08PinHub implements GestaoSqlHubPort {
  readonly actors = new Map<string, HubActor>();
  readonly publications = new Map<string, GestaoSqlPublication>();
  readonly policies = new Map<string, GestaoSqlPolicy>();
  readonly operations = new Map<string, GestaoSqlOperationRecord>();
  readonly restAdapterUsed = false;
  readonly f04LiveSocket = false;
  readonly f07Actions = false;
  readonly realEngineCertified = false;
  schemaResources: readonly string[] = ["vendas", "clientes", "folha_privada"];
  executeOutcome: GestaoSqlExecuteOutcome = {
    rows: 2,
    truncated: false,
    executionId: "exec-1",
    outcomeUnknown: false,
  };
  batchMode: "ok" | "unknown" | "agent_offline" = "ok";
  cancelMode: "ok" | "unknown" = "ok";
  operationExecuteState: GestaoSqlOperationState = "concluida";
  revokeAfterBatchItems = 0;
  private batchSent = 0;

  seedClient(): HubActor & { readonly sourceId: string; readonly agentId: string } {
    const credentialSecret = opaque();
    const actor: HubActor = {
      subjectId: randomUUID(),
      kind: "client",
      accessToken: opaque(),
      credentialFingerprint: fingerprintOf(credentialSecret),
      credentialVersion: 1,
    };
    this.actors.set(actor.accessToken, actor);
    const sourceId = randomUUID();
    const agentId = randomUUID();
    this.policies.set(sourceId, {
      sourceId,
      database: "VENDAS",
      revoked: false,
      credentialFingerprint: actor.credentialFingerprint,
      credentialVersion: 1,
    });
    return { ...actor, sourceId, agentId };
  }

  seedReadPublication(input: {
    readonly agentId: string;
    readonly sourceId: string;
    readonly resources?: readonly string[];
    readonly params?: readonly string[];
  }): GestaoSqlPublication {
    const publication: GestaoSqlPublication = {
      publicationId: randomUUID(),
      skillId: randomUUID(),
      sourceId: input.sourceId,
      agentId: input.agentId,
      effect: "select",
      grantedResources: input.resources ?? ["vendas", "clientes"],
      allowedParams: input.params ?? ["inicio", "fim"],
      adopted: false,
    };
    this.publications.set(publication.publicationId, publication);
    return publication;
  }

  seedWritePublication(input: {
    readonly agentId: string;
    readonly sourceId: string;
  }): GestaoSqlPublication {
    const publication: GestaoSqlPublication = {
      publicationId: randomUUID(),
      skillId: randomUUID(),
      sourceId: input.sourceId,
      agentId: input.agentId,
      effect: "insert",
      grantedResources: ["vendas"],
      allowedParams: ["codigo"],
      adopted: false,
    };
    this.publications.set(publication.publicationId, publication);
    return publication;
  }

  rotateCredential(accessToken: string, sourceId: string): void {
    const actor = this.actors.get(accessToken);
    const policy = this.policies.get(sourceId);
    if (!actor || !policy) {
      return;
    }
    actor.credentialFingerprint = fingerprintOf(opaque());
    actor.credentialVersion += 1;
    this.policies.set(sourceId, {
      ...policy,
      credentialFingerprint: actor.credentialFingerprint,
      credentialVersion: actor.credentialVersion,
    });
  }

  revokePolicy(sourceId: string): void {
    const policy = this.policies.get(sourceId);
    if (!policy) {
      return;
    }
    this.policies.set(sourceId, { ...policy, revoked: true });
  }

  seedApprovedOperation(input: {
    readonly agentId: string;
    readonly consumerId: string;
    readonly sourceId: string;
    readonly fingerprint: string;
    readonly state?: GestaoSqlOperationState;
    readonly consumed?: boolean;
  }): GestaoSqlOperationRecord {
    const record: GestaoSqlOperationRecord = {
      operationId: randomUUID(),
      approvalId: randomUUID(),
      agentId: input.agentId,
      fingerprint: input.fingerprint,
      consumerId: input.consumerId,
      sourceId: input.sourceId,
      state: input.state ?? "aprovada",
      rollbackConfirmed: false,
      consumed: input.consumed === true,
    };
    this.operations.set(record.operationId, record);
    return record;
  }

  async resolveSession(accessToken: string): Promise<GestaoSqlSession | null> {
    const actor = this.actors.get(accessToken);
    return actor
      ? {
          subjectId: actor.subjectId,
          kind: "client",
          credentialFingerprint: actor.credentialFingerprint,
          credentialVersion: actor.credentialVersion,
        }
      : null;
  }

  async publication(publicationId: string): Promise<GestaoSqlPublication | null> {
    return this.publications.get(publicationId) ?? null;
  }

  async policy(sourceId: string): Promise<GestaoSqlPolicy | null> {
    return this.policies.get(sourceId) ?? null;
  }

  async describeSchema(): Promise<GestaoSqlSchemaPage> {
    return { resources: this.schemaResources };
  }

  async executePublished(): Promise<GestaoSqlExecuteOutcome> {
    return { ...this.executeOutcome, executionId: randomUUID() };
  }

  async executePublishedBatch(): Promise<GestaoSqlHubCommandResult> {
    this.batchSent += 1;
    if (this.revokeAfterBatchItems > 0 && this.batchSent >= this.revokeAfterBatchItems) {
      for (const [sourceId, policy] of this.policies) {
        this.policies.set(sourceId, { ...policy, revoked: true });
      }
    }
    if (this.batchMode === "unknown") {
      return {
        httpStatus: 202,
        hubAvailable: true,
        agentReachable: false,
        outcomeUnknown: true,
        envelope: { notification: true },
      };
    }
    if (this.batchMode === "agent_offline") {
      return {
        httpStatus: 200,
        hubAvailable: true,
        agentReachable: false,
        outcomeUnknown: false,
        envelope: { error: { code: -32000, message: "agent_offline" } },
      };
    }
    return {
      httpStatus: 200,
      hubAvailable: true,
      agentReachable: true,
      outcomeUnknown: false,
      envelope: { result: { rows: 1 } },
    };
  }

  async cancelQuery(): Promise<GestaoSqlHubCommandResult> {
    if (this.cancelMode === "unknown") {
      return {
        httpStatus: 202,
        hubAvailable: true,
        agentReachable: false,
        outcomeUnknown: true,
        envelope: {},
      };
    }
    return {
      httpStatus: 200,
      hubAvailable: true,
      agentReachable: true,
      outcomeUnknown: false,
      envelope: { cancelled: true },
    };
  }

  async operationExecute(input: {
    readonly approvalId: string;
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationRecord> {
    const session = await this.resolveSession(input.accessToken);
    const existing = this.operations.get(input.operationId);
    if (
      !session ||
      existing?.consumerId !== session.subjectId ||
      existing.agentId !== input.agentId ||
      existing.sourceId !== input.sourceId ||
      existing.approvalId !== input.approvalId ||
      existing.fingerprint !== input.fingerprint
    ) {
      throw new Error("Invalid Client approval");
    }
    if (existing.consumed || existing.state !== "aprovada") return existing;
    const record: GestaoSqlOperationRecord = {
      ...existing,
      state: this.operationExecuteState,
      consumed: true,
    };
    this.operations.set(input.operationId, record);
    return record;
  }

  async operationGet(input: {
    readonly accessToken: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationRecord | null> {
    void input.accessToken;
    const record = this.operations.get(input.operationId);
    if (record?.fingerprint !== input.fingerprint) {
      return null;
    }
    return record;
  }

  async operationCancel(input: {
    readonly accessToken: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationRecord> {
    const current = await this.operationGet(input);
    if (!current) {
      throw new Error("missing operation");
    }
    const next: GestaoSqlOperationRecord = {
      ...current,
      state: "cancelamento_solicitado",
      rollbackConfirmed: false,
    };
    this.operations.set(current.operationId, next);
    return next;
  }
}
