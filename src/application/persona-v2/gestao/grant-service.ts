import { createHash, randomUUID } from "node:crypto";
import { GestaoManagementGrant } from "../../../domain/persona-v2/gestao/grant-entity.js";
import type { GestaoGrantPrincipalType } from "../../../domain/persona-v2/gestao/grant-entity.js";
import {
  GestaoGrantConflictError,
  type GestaoGrantStore,
  type GestaoPrincipalPort,
} from "../../../domain/ports/gestao-grant.port.js";
import { allowsNewAgentIds, normalizeGrantActions } from "./grant-actions.js";
import type { H03GrantActionV1 } from "./h03-contract.js";
import {
  grantAllowsAction,
  grantAllowsAgentRequest,
  minExpiry,
  mixedAgentBatch,
  permissionsContainedBy,
} from "./grant-authorization.js";
import {
  assertOpaqueManagementGrantProof,
  createManagementGrantProof,
  hashManagementGrantProof,
  isJwtLike,
  opaqueAccountRef,
} from "./grant-proof.js";
import {
  h03Err,
  h03Ok,
  type H03AuthorizeIntentV1,
  type H03ErroV1,
  type H03IssueReceiptV1,
  type H03Result,
  type H03VinculoGrantV1,
} from "./h03-contract.js";

export interface ManagementGrantIssueInput {
  readonly attemptId: string;
  readonly profile: "client" | "owner" | "admin";
  readonly principalType: GestaoGrantPrincipalType;
  readonly principalId: string;
  readonly personaId: string | null;
  readonly origin: string;
  readonly actions: readonly string[];
  readonly agentIds: readonly string[];
  readonly expiresAt: Date;
  readonly authorityVersion: number;
  readonly credentialsUpdatedAt: Date;
  readonly bindingRevision: number;
  readonly actor: "human_session";
  readonly ceiling?: {
    readonly actions: readonly string[];
    readonly agentIds: readonly string[] | null;
  };
}

export interface ManagementGrantProofPresentation {
  readonly proof: string;
  readonly origin: string;
  readonly authorityVersion: number;
  readonly credentialsUpdatedAt: Date;
  readonly personaId: string | null;
  readonly selectedGrantIds?: readonly string[];
}

interface GrantIssueContext {
  readonly attemptId: string;
  readonly contentHash: string;
  readonly grantId: string;
  readonly credentialsUpdatedAt: number;
  readonly bindingRevision: number;
}

const contentHashOf = (input: ManagementGrantIssueInput): string =>
  createHash("sha256")
    .update(
      JSON.stringify({
        profile: input.profile,
        principalType: input.principalType,
        principalId: input.principalId,
        personaId: input.personaId,
        origin: input.origin,
        actions: [...input.actions].sort(),
        agentIds: [...input.agentIds].sort(),
        expiresAt: input.expiresAt.toISOString(),
        bindingRevision: input.bindingRevision,
      }),
    )
    .digest("hex");

const gestaoError = (httpStatus: H03ErroV1["httpStatus"], supportId: string): H03ErroV1 => {
  const code: H03ErroV1["code"] =
    httpStatus === 401
      ? "GESTAO_AUTH_REQUIRED"
      : httpStatus === 409
        ? "GESTAO_VERSION_CONFLICT"
        : httpStatus === 429
          ? "GESTAO_LIMIT_EXCEEDED"
          : httpStatus === 503
            ? "GESTAO_UNAVAILABLE"
            : httpStatus === 400
              ? "GESTAO_VALIDATION"
              : "GESTAO_FORBIDDEN";
  return { code, httpStatus, supportId, retry: false };
};

/**
 * MCP-side H03 grant service. `registeredOrigins` starts empty; P00 injects
 * the MCP origin. Issue, list, revoke and authorize never recover a secret on
 * GET or replay.
 */
export class ManagementGrantService {
  private readonly issueContext = new Map<string, GrantIssueContext>();
  private readonly attemptIndex = new Map<string, string>();

  constructor(
    private readonly grants: GestaoGrantStore,
    private readonly principals: GestaoPrincipalPort,
    private readonly registeredOrigins: ReadonlySet<string> = new Set(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async issue(input: ManagementGrantIssueInput): Promise<H03Result<H03IssueReceiptV1>> {
    const supportId = input.attemptId;
    if (input.actor !== "human_session") {
      return h03Err(gestaoError(403, supportId));
    }
    const hashed = contentHashOf(input);
    const existingAttempt = this.attemptIndex.get(input.attemptId);
    if (existingAttempt !== undefined) {
      const prior = this.issueContext.get(existingAttempt);
      if (prior !== undefined && prior.contentHash !== hashed) {
        return h03Err(gestaoError(409, supportId));
      }
      const grant = await this.grants.findById(existingAttempt);
      if (grant) {
        return h03Ok({
          grantId: grant.id,
          proof: "",
          grant: this.toVinculo(grant, prior?.bindingRevision ?? 1),
        });
      }
    }

    const originCheck = this.assertOrigin(input.origin, supportId);
    if (!originCheck.ok) {
      return originCheck;
    }
    const principal = await this.principals.read(input.principalType, input.principalId);
    if (principal?.status !== "active") {
      return h03Err(gestaoError(403, supportId));
    }
    if (principal.authorityVersion !== input.authorityVersion) {
      return h03Err(gestaoError(401, supportId));
    }
    if (principal.credentialsUpdatedAt.getTime() !== input.credentialsUpdatedAt.getTime()) {
      return h03Err(gestaoError(401, supportId));
    }
    if (input.profile === "client") {
      if (input.principalType !== "client" || input.personaId === null) {
        return h03Err(gestaoError(403, supportId));
      }
    }
    if (input.profile === "owner" || input.profile === "admin") {
      if (input.principalType !== "user") {
        return h03Err(gestaoError(403, supportId));
      }
    }
    if (input.profile === "admin" && principal.role !== "admin") {
      return h03Err(gestaoError(403, supportId));
    }

    const actions = normalizeGrantActions(input.actions);
    if (
      actions.length === 0 ||
      (actions.some((a) => a === "consultar_clientes" || a === "consultar_vinculos") &&
        (input.profile !== "owner" ||
          !actions.includes("consultar") ||
          input.personaId !== null ||
          (!input.agentIds?.length &&
            actions.some((a) => a !== "consultar" && a !== "consultar_clientes"))))
    ) {
      return h03Err(gestaoError(403, supportId));
    }
    if (input.ceiling) {
      const contained = permissionsContainedBy(
        { actions, agentIds: input.agentIds },
        input.ceiling,
      );
      if (!contained) {
        return h03Err(gestaoError(403, supportId));
      }
    }
    if (input.expiresAt.getTime() <= this.now().getTime()) {
      return h03Err(gestaoError(403, supportId));
    }

    const proof = createManagementGrantProof();
    const grant = new GestaoManagementGrant({
      id: randomUUID(),
      principalType: input.principalType,
      profile: input.profile,
      origin: input.origin,
      proofHash: hashManagementGrantProof(proof),
      actions,
      agentIds: [...input.agentIds],
      personaId: input.personaId,
      authorityVersionAtIssue: principal.authorityVersion,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: this.now(),
      ...(input.principalType === "user" ? { userId: input.principalId } : {}),
      ...(input.principalType === "client" ? { clientId: input.principalId } : {}),
    });
    try {
      await this.grants.save(grant);
    } catch (error: unknown) {
      if (error instanceof GestaoGrantConflictError) {
        return h03Err(gestaoError(409, supportId));
      }
      throw error;
    }
    this.issueContext.set(grant.id, {
      attemptId: input.attemptId,
      contentHash: hashed,
      grantId: grant.id,
      credentialsUpdatedAt: input.credentialsUpdatedAt.getTime(),
      bindingRevision: input.bindingRevision,
    });
    this.attemptIndex.set(input.attemptId, grant.id);
    return h03Ok({
      grantId: grant.id,
      proof,
      grant: this.toVinculo(grant, input.bindingRevision),
    });
  }

  async listPublic(
    principalType: GestaoGrantPrincipalType,
    principalId: string,
  ): Promise<readonly H03VinculoGrantV1[]> {
    const rows = await this.grants.listByPrincipal(principalType, principalId);
    const now = this.now();
    return rows
      .filter((grant) => !grant.isRevoked(now))
      .map((grant) => this.toVinculo(grant, this.issueContext.get(grant.id)?.bindingRevision ?? 1));
  }

  async revoke(input: {
    readonly grantId: string;
    readonly actor: "human_session";
    readonly actorUserId?: string;
  }): Promise<H03Result<H03VinculoGrantV1>> {
    const supportId = input.grantId;
    if (input.actor !== "human_session") {
      return h03Err(gestaoError(403, supportId));
    }
    const revoked = await this.grants.revoke(input.grantId, input.actorUserId, this.now());
    if (!revoked) {
      return h03Err(gestaoError(403, supportId));
    }
    return h03Ok(this.toVinculo(revoked, this.issueContext.get(revoked.id)?.bindingRevision ?? 1));
  }

  async readAttempt(attemptId: string): Promise<H03VinculoGrantV1 | null> {
    const grantId = this.attemptIndex.get(attemptId);
    if (grantId === undefined) {
      return null;
    }
    const grant = await this.grants.findById(grantId);
    if (!grant) {
      return null;
    }
    return this.toVinculo(grant, this.issueContext.get(grant.id)?.bindingRevision ?? 1);
  }

  async authorize(
    presentation: ManagementGrantProofPresentation,
    intent: H03AuthorizeIntentV1,
  ): Promise<H03Result<GestaoManagementGrant>> {
    const supportId = randomUUID();
    if (isJwtLike(presentation.proof) || !assertOpaqueManagementGrantProof(presentation.proof)) {
      return h03Err(gestaoError(401, supportId));
    }
    const originCheck = this.assertOrigin(presentation.origin, supportId);
    if (!originCheck.ok) {
      return originCheck;
    }
    const grant = await this.grants.findActiveByProofHash(
      hashManagementGrantProof(presentation.proof),
    );
    if (!grant) {
      return h03Err(gestaoError(403, supportId));
    }
    if (grant.origin !== presentation.origin) {
      return h03Err(gestaoError(403, supportId));
    }
    const now = this.now();
    if (grant.isRevoked(now)) {
      return h03Err(gestaoError(403, supportId));
    }
    const principalId = grant.principalType === "user" ? grant.userId : grant.clientId;
    if (principalId === undefined) {
      return h03Err(gestaoError(403, supportId));
    }
    const principal = await this.principals.read(grant.principalType, principalId);
    if (principal?.status !== "active") {
      return h03Err(gestaoError(403, supportId));
    }
    if (principal.authorityVersion !== presentation.authorityVersion) {
      return h03Err(gestaoError(401, supportId));
    }
    if (principal.authorityVersion !== grant.authorityVersionAtIssue) {
      return h03Err(gestaoError(403, supportId));
    }
    if (principal.credentialsUpdatedAt.getTime() !== presentation.credentialsUpdatedAt.getTime()) {
      return h03Err(gestaoError(401, supportId));
    }
    const issuedCredentials = this.issueContext.get(grant.id)?.credentialsUpdatedAt;
    if (
      issuedCredentials !== undefined &&
      issuedCredentials !== principal.credentialsUpdatedAt.getTime()
    ) {
      return h03Err(gestaoError(403, supportId));
    }
    if (grant.profile === "client") {
      if (grant.personaId === null || grant.personaId !== presentation.personaId) {
        return h03Err(gestaoError(403, supportId));
      }
      if (intent.clientId === null || grant.clientId !== intent.clientId) {
        return h03Err(gestaoError(403, supportId));
      }
    }
    if (grant.profile !== "client" && presentation.personaId !== null) {
      return h03Err(gestaoError(403, supportId));
    }
    const selected = presentation.selectedGrantIds;
    if (selected?.length === 0) {
      return h03Err(gestaoError(403, supportId));
    }
    if (selected !== undefined && !selected.includes(grant.id)) {
      return h03Err(gestaoError(403, supportId));
    }
    const agentIds = intent.agentIds ?? (intent.agentId !== null ? [intent.agentId] : []);
    if (mixedAgentBatch({ selectedAgentIds: grant.agentIds, requestedAgentIds: agentIds })) {
      return h03Err(gestaoError(403, supportId));
    }
    const requestActions: ReadonlySet<H03GrantActionV1> = new Set([
      "primeiro_pedido_selecionados",
      "primeiro_pedido_novo_id",
      "reenviar",
      "reabrir",
    ]);
    if (requestActions.has(intent.action)) {
      const allowed = grantAllowsAgentRequest({
        grant: { actions: grant.actions, agentIds: grant.agentIds },
        action: intent.action as Exclude<
          H03GrantActionV1,
          "consultar" | "preparar_decisao" | "consultar_clientes" | "consultar_vinculos"
        >,
        agentIds,
      });
      if (!allowed) {
        return h03Err(gestaoError(403, supportId));
      }
    } else {
      const allowed = grantAllowsAction({
        grant: { actions: grant.actions, agentIds: grant.agentIds },
        action: intent.action,
        agentId: intent.agentId,
        now,
        expiresAt: grant.expiresAt,
      });
      if (!allowed) {
        return h03Err(gestaoError(403, supportId));
      }
    }
    return h03Ok(grant);
  }

  effectiveExpiry(grant: GestaoManagementGrant, consentExpiry: Date | null): Date | null {
    return minExpiry(grant.expiresAt, consentExpiry);
  }

  toVinculo(grant: GestaoManagementGrant, revision: number): H03VinculoGrantV1 {
    const principalId =
      grant.principalType === "user" ? (grant.userId ?? "") : (grant.clientId ?? "");
    return {
      grantId: grant.id,
      accountRef: opaqueAccountRef(grant.principalType, principalId),
      clientId: grant.clientId ?? null,
      revision,
      agentIds: grant.agentIds === null ? [] : [...grant.agentIds],
      actions: normalizeGrantActions(grant.actions),
      newIds: allowsNewAgentIds(grant.actions),
      expiresAt: grant.expiresAt.toISOString(),
    };
  }

  private assertOrigin(origin: string, supportId: string): H03Result<true> {
    if (!this.registeredOrigins.has(origin)) {
      return h03Err(gestaoError(403, supportId));
    }
    return h03Ok(true);
  }
}
