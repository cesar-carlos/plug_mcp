import { createHash, randomUUID } from "node:crypto";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import {
  GESTAO_F08_EXTENSIONS,
  bulkInsertGuarantee,
  cancelUsesOriginalCredential,
  classifyBatchEffects,
  type GestaoSqlBatchResult,
  type GestaoSqlCancelResult,
  type GestaoSqlImportResult,
  type GestaoSqlInspectResult,
  type GestaoSqlOperationReceipt,
  type GestaoSqlPublication,
  type GestaoSqlQueryResult,
} from "../../domain/persona-v2/gestao/sql.js";
import type { GestaoSqlHubPort, GestaoSqlSession } from "../../domain/ports/gestao-sql.port.js";

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface StoredQuery {
  readonly executionId: string;
  readonly subjectId: string;
  readonly sourceId: string;
  readonly credentialFingerprint: string;
  readonly credentialVersion: number;
}

interface StoredBatchReview {
  readonly reviewId: string;
  readonly subjectId: string;
  readonly agentId: string;
  readonly sourceId: string;
  readonly publicationIds: readonly string[];
  readonly orderFingerprint: string;
  readonly expiresAtMs: number;
}

interface PartialImport {
  readonly attemptId: string;
  readonly partial: true;
}

export class GestaoSql {
  private readonly queries = new Map<string, StoredQuery>();
  private readonly batchReviews = new Map<string, StoredBatchReview>();
  private readonly partialImports = new Map<string, PartialImport>();

  constructor(
    private readonly hub: GestaoSqlHubPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async inspect(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly publicationId: string;
  }): Promise<GestaoSqlInspectResult> {
    const session = await this.requireSession(input.accessToken);
    this.assertUuid(input.agentId, "agentId");
    this.assertUuid(input.sourceId, "sourceId");
    const publication = await this.requirePublication(input.publicationId, input);
    await this.requirePolicy(input.sourceId, session);
    const page = await this.hub.describeSchema({
      accessToken: input.accessToken,
      agentId: input.agentId,
      sourceId: input.sourceId,
    });
    const granted = new Set(publication.grantedResources);
    return {
      kind: "inspecao",
      method: "sql.describeSchema",
      agentId: input.agentId,
      sourceId: input.sourceId,
      adopted: false,
      resources: page.resources.filter((resource) => granted.has(resource)),
      coverage: "granted_scope",
    };
  }

  async execute(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly publicationId: string;
    readonly params: Readonly<Record<string, unknown>>;
    readonly sql?: unknown;
  }): Promise<GestaoSqlQueryResult> {
    this.refuseFreeSql(input.sql);
    const session = await this.requireSession(input.accessToken);
    this.assertUuid(input.agentId, "agentId");
    const publication = await this.requirePublication(input.publicationId, input);
    if (publication.effect !== "select") {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Consulta usa somente publicação de leitura. Escrita segue operação aprovada.",
      );
    }
    this.assertParams(publication, input.params);
    const policy = await this.requirePolicy(input.sourceId, session);
    const outcome = await this.hub.executePublished({
      accessToken: input.accessToken,
      agentId: input.agentId,
      sourceId: input.sourceId,
      publicationId: input.publicationId,
      params: input.params,
    });
    if (outcome.outcomeUnknown) {
      throw new GestaoFailure(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        randomUUID(),
        "Resultado incerto. Consulte o comprovante. Não reenvie.",
      );
    }
    this.queries.set(outcome.executionId, {
      executionId: outcome.executionId,
      subjectId: session.subjectId,
      sourceId: input.sourceId,
      credentialFingerprint: policy.credentialFingerprint,
      credentialVersion: policy.credentialVersion,
    });
    return {
      kind: "consulta",
      method: "sql.execute",
      publicationId: input.publicationId,
      executionId: outcome.executionId,
      truncated: outcome.truncated,
      complete: !outcome.truncated,
      rows: outcome.rows,
      retry: false,
      realEngineCertified: false,
    };
  }

  previewBatch(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly publicationIds: readonly string[];
  }): Promise<{ readonly reviewId: string; readonly orderFingerprint: string }> {
    return this.buildBatchReview(input);
  }

  async confirmBatch(input: {
    readonly accessToken: string;
    readonly reviewId: string;
    readonly publicationIds: readonly string[];
  }): Promise<GestaoSqlBatchResult> {
    const session = await this.requireSession(input.accessToken);
    const review = this.batchReviews.get(input.reviewId);
    if (review?.subjectId !== session.subjectId) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Prévia de lote inválida.");
    }
    if (review.expiresAtMs <= this.now().getTime()) {
      this.batchReviews.delete(input.reviewId);
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Prévia de lote expirada.");
    }
    const orderFingerprint = this.orderFingerprint(input.publicationIds);
    if (orderFingerprint !== review.orderFingerprint) {
      throw new GestaoFailure(
        "GESTAO_VERSION_CONFLICT",
        409,
        randomUUID(),
        "A ordem do lote mudou após a aprovação. Não envie.",
      );
    }
    const publications: GestaoSqlPublication[] = [];
    for (const publicationId of input.publicationIds) {
      publications.push(
        await this.requirePublication(publicationId, {
          agentId: review.agentId,
          sourceId: review.sourceId,
        }),
      );
    }
    const batchKind = classifyBatchEffects(publications.map((item) => item.effect));
    if (batchKind === "mixed_or_write") {
      return {
        kind: "lote",
        method: "sql.executeBatch",
        batchKind,
        sent: false,
        retry: false,
        items: publications.map((item) => ({
          publicationId: item.publicationId,
          success: false,
          sent: false,
          error: GESTAO_F08_EXTENSIONS[1]?.id ?? "f08.executeBatch.write.v1",
        })),
      };
    }
    const items: GestaoSqlBatchResult["items"][number][] = [];
    let sentAny = false;
    for (const publication of publications) {
      const policy = await this.hub.policy(review.sourceId);
      if (
        !policy ||
        policy.revoked ||
        policy.credentialFingerprint !== session.credentialFingerprint
      ) {
        items.push({
          publicationId: publication.publicationId,
          success: false,
          sent: false,
          error: "GESTAO_FORBIDDEN",
        });
        continue;
      }
      sentAny = true;
      const remote = await this.hub.executePublishedBatch({
        accessToken: input.accessToken,
        agentId: review.agentId,
        sourceId: review.sourceId,
        items: [{ publicationId: publication.publicationId }],
      });
      if (remote.outcomeUnknown || remote.httpStatus === 202) {
        throw new GestaoFailure(
          "GESTAO_OUTCOME_UNKNOWN",
          503,
          randomUUID(),
          "Lote com desfecho incerto. Não reenvie nem decomponha.",
        );
      }
      items.push({
        publicationId: publication.publicationId,
        success: remote.httpStatus === 200 && remote.agentReachable,
        sent: true,
        error: remote.agentReachable ? null : "GESTAO_UNAVAILABLE",
      });
    }
    this.batchReviews.delete(input.reviewId);
    return {
      kind: "lote",
      method: "sql.executeBatch",
      batchKind: "read_only",
      sent: sentAny,
      retry: false,
      items,
    };
  }

  async importRows(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly publicationId: string;
    readonly attemptId: string;
    readonly atomicityProven?: boolean;
    readonly sql?: unknown;
  }): Promise<GestaoSqlImportResult> {
    this.refuseFreeSql(input.sql);
    await this.requireSession(input.accessToken);
    this.assertUuid(input.attemptId, "attemptId");
    await this.requirePublication(input.publicationId, input);
    if (this.partialImports.has(input.attemptId)) {
      throw new GestaoFailure(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        randomUUID(),
        "Escrita parcial já registrada. Não repita a importação.",
      );
    }
    if (!bulkInsertGuarantee(input.atomicityProven === true)) {
      const extension = GESTAO_F08_EXTENSIONS[0];
      if (!extension) {
        throw new GestaoFailure("GESTAO_UNAVAILABLE", 503, randomUUID(), "Extensão ausente.");
      }
      return {
        kind: "importacao",
        method: "sql.bulkInsert",
        sent: false,
        retry: false,
        extension: {
          id: extension.id,
          method: "sql.bulkInsert",
          available: false,
          untilThen: "refuse",
        },
      };
    }
    throw new GestaoFailure(
      "GESTAO_UNAVAILABLE",
      503,
      randomUUID(),
      "Atomicidade de importação não está contratada neste pin.",
    );
  }

  async cancelQuery(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly executionId: string;
  }): Promise<GestaoSqlCancelResult> {
    const session = await this.requireSession(input.accessToken);
    const stored = this.queries.get(input.executionId);
    if (stored?.subjectId !== session.subjectId) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Consulta não autorizada.");
    }
    const policy = await this.requirePolicy(stored.sourceId, session);
    const rotated = policy.credentialVersion !== stored.credentialVersion;
    if (
      !cancelUsesOriginalCredential(
        stored.credentialFingerprint,
        policy.credentialFingerprint,
        rotated,
      )
    ) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Cancelamento exige a credencial original. Rotação não reaproveita o segredo.",
      );
    }
    const remote = await this.hub.cancelQuery({
      accessToken: input.accessToken,
      agentId: input.agentId,
      executionId: input.executionId,
      credentialFingerprint: stored.credentialFingerprint,
    });
    if (remote.outcomeUnknown || remote.httpStatus === 202) {
      throw new GestaoFailure(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        randomUUID(),
        "Cancelamento incerto. Não presuma efeito nem reenvie a consulta.",
      );
    }
    return {
      kind: "cancelamento_consulta",
      method: "sql.cancel",
      requested: true,
      confirmed: remote.httpStatus === 200 && remote.agentReachable,
      retry: false,
    };
  }

  async executeOperation(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly operationId: string;
    readonly fingerprint: string;
    readonly approvalId: string;
  }): Promise<GestaoSqlOperationReceipt> {
    const session = await this.requireSession(input.accessToken);
    this.assertUuid(input.operationId, "operationId");
    this.assertUuid(input.approvalId, "approvalId");
    this.assertFingerprint(input.fingerprint);
    await this.requirePolicy(input.sourceId, session);
    const existing = await this.hub.operationGet({
      accessToken: input.accessToken,
      operationId: input.operationId,
      fingerprint: input.fingerprint,
    });
    if (
      existing?.consumerId !== session.subjectId ||
      existing.operationId !== input.operationId ||
      existing.fingerprint !== input.fingerprint ||
      existing.sourceId !== input.sourceId ||
      existing.agentId !== input.agentId ||
      existing.approvalId !== input.approvalId
    ) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Aprovação incompatível com esta operação.",
      );
    }
    if (existing.consumed || existing.state !== "aprovada") {
      return this.receipt("sql.operation.execute", existing);
    }
    const record = await this.hub.operationExecute({ ...input });
    if (record.state === "resultado_desconhecido") {
      throw new GestaoFailure(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        randomUUID(),
        "Desfecho incerto. Consulte o comprovante. Não reexecute.",
      );
    }
    return this.receipt("sql.operation.execute", record);
  }

  async getOperation(input: {
    readonly accessToken: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationReceipt> {
    const session = await this.requireSession(input.accessToken);
    this.assertFingerprint(input.fingerprint);
    const record = await this.hub.operationGet({
      accessToken: input.accessToken,
      operationId: input.operationId,
      fingerprint: input.fingerprint,
    });
    if (record?.consumerId !== session.subjectId) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Comprovante restrito à operação autorizada.",
      );
    }
    return this.receipt("sql.operation.get", record);
  }

  async cancelOperation(input: {
    readonly accessToken: string;
    readonly operationId: string;
    readonly fingerprint: string;
  }): Promise<GestaoSqlOperationReceipt> {
    const session = await this.requireSession(input.accessToken);
    this.assertFingerprint(input.fingerprint);
    const current = await this.hub.operationGet({
      accessToken: input.accessToken,
      operationId: input.operationId,
      fingerprint: input.fingerprint,
    });
    if (current?.consumerId !== session.subjectId) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Operação não autorizada.");
    }
    await this.requirePolicy(current.sourceId, session);
    if (current.state === "resultado_desconhecido") {
      return this.receipt("sql.operation.cancel", {
        ...current,
        state: "resultado_desconhecido",
        rollbackConfirmed: false,
      });
    }
    const record = await this.hub.operationCancel({
      accessToken: input.accessToken,
      operationId: input.operationId,
      fingerprint: input.fingerprint,
    });
    return this.receipt("sql.operation.cancel", record);
  }

  markPartialImportForTest(attemptId: string): void {
    this.partialImports.set(attemptId, { attemptId, partial: true });
  }

  private async buildBatchReview(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly sourceId: string;
    readonly publicationIds: readonly string[];
  }): Promise<{ readonly reviewId: string; readonly orderFingerprint: string }> {
    const session = await this.requireSession(input.accessToken);
    if (input.publicationIds.length < 1 || input.publicationIds.length > 32) {
      throw new GestaoFailure(
        "GESTAO_LIMIT_EXCEEDED",
        413,
        randomUUID(),
        "Informe de 1 a 32 itens.",
      );
    }
    const publications: GestaoSqlPublication[] = [];
    for (const publicationId of input.publicationIds) {
      publications.push(await this.requirePublication(publicationId, input));
    }
    const batchKind = classifyBatchEffects(publications.map((item) => item.effect));
    if (batchKind === "mixed_or_write") {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        randomUUID(),
        "Lote misto recusado. Use operação aprovada. Não decomponha o lote.",
      );
    }
    await this.requirePolicy(input.sourceId, session);
    const orderFingerprint = this.orderFingerprint(input.publicationIds);
    const reviewId = randomUUID();
    this.batchReviews.set(reviewId, {
      reviewId,
      subjectId: session.subjectId,
      agentId: input.agentId,
      sourceId: input.sourceId,
      publicationIds: input.publicationIds,
      orderFingerprint,
      expiresAtMs: this.now().getTime() + 15 * 60 * 1000,
    });
    return { reviewId, orderFingerprint };
  }

  private receipt(
    method: GestaoSqlOperationReceipt["method"],
    record: {
      readonly operationId: string;
      readonly fingerprint: string;
      readonly state: GestaoSqlOperationReceipt["state"];
      readonly rollbackConfirmed: boolean;
    },
  ): GestaoSqlOperationReceipt {
    return {
      kind: "comprovante",
      method,
      operationId: record.operationId,
      fingerprint: record.fingerprint,
      state: record.state,
      requested: method === "sql.operation.cancel",
      rollbackConfirmed: record.rollbackConfirmed,
      reexecuted: false,
      retry: false,
    };
  }

  private async requireSession(accessToken: string): Promise<GestaoSqlSession> {
    const session = await this.hub.resolveSession(accessToken);
    if (!session) {
      throw new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), "Sessão ausente.");
    }
    return session;
  }

  private async requirePublication(
    publicationId: string,
    input: { readonly agentId: string; readonly sourceId: string },
  ): Promise<GestaoSqlPublication> {
    this.assertUuid(publicationId, "publicationId");
    const publication = await this.hub.publication(publicationId);
    if (publication?.agentId !== input.agentId || publication?.sourceId !== input.sourceId) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Publicação inexistente ou fora do vínculo.",
      );
    }
    return publication;
  }

  private async requirePolicy(
    sourceId: string,
    session: GestaoSqlSession,
  ): Promise<NonNullable<Awaited<ReturnType<GestaoSqlHubPort["policy"]>>>> {
    const policy = await this.hub.policy(sourceId);
    if (!policy || policy.revoked) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Política ausente ou revogada.",
      );
    }
    if (policy.credentialFingerprint !== session.credentialFingerprint) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Credencial da sessão não coincide com a política vigente.",
      );
    }
    return policy;
  }

  private assertParams(
    publication: GestaoSqlPublication,
    params: Readonly<Record<string, unknown>>,
  ): void {
    const allowed = new Set(publication.allowedParams);
    for (const key of Object.keys(params)) {
      if (!allowed.has(key)) {
        throw new GestaoFailure(
          "GESTAO_FORBIDDEN",
          403,
          randomUUID(),
          "Parâmetro fora da publicação.",
        );
      }
    }
  }

  private refuseFreeSql(sql: unknown): void {
    if (sql !== undefined) {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "SQL livre no pedido é recusado. Use a publicação.",
      );
    }
  }

  private orderFingerprint(publicationIds: readonly string[]): string {
    return createHash("sha256").update(publicationIds.join("\n"), "utf8").digest("hex");
  }

  private assertFingerprint(value: string): void {
    if (!/^[a-f0-9]{64}$/.test(value)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "fingerprint inválido.");
    }
  }

  private assertUuid(value: string, field: string): void {
    if (!uuidRe.test(value)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), `${field} inválido.`);
    }
  }
}
