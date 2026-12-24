/** F08 SQL inspection, query, batch, import, cancel and operation receipts. */

export const GESTAO_F08_PORT = 5368 as const;

export const GESTAO_F08_RPC = [
  "sql.describeSchema",
  "sql.bulkInsert",
  "sql.cancel",
  "sql.execute",
  "sql.executeBatch",
  "sql.operation.execute",
  "sql.operation.get",
  "sql.operation.cancel",
] as const;

export type GestaoF08Rpc = (typeof GESTAO_F08_RPC)[number];

export const GESTAO_F08_PIN_GAPS = [
  "NO_F04_LIVE_SOCKET",
  "NO_F07_ACTIONS",
  "H066_CLOSED_ONLY_IN_I03",
  "NO_REAL_ENGINE_FIXTURE",
  "NO_MCP_GESTAO_TOOLS",
  "NO_PRODUCTION_MOUNT",
  "BULK_INSERT_ATOMICITY_UNPROVEN",
  "BATCH_WRITE_CONTRACT_UNPROVEN",
] as const;

export type GestaoF08PinGap = (typeof GESTAO_F08_PIN_GAPS)[number];

export const GESTAO_F08_EXTENSIONS = [
  {
    id: "f08.bulkInsert.atomicity.v1",
    method: "sql.bulkInsert",
    reason:
      "O pin REST não prova atomicidade nem conciliação. Parallel/BCP pode deixar escrita parcial.",
    untilThen: "refuse",
  },
  {
    id: "f08.executeBatch.write.v1",
    method: "sql.executeBatch",
    reason:
      "A opção transaction do lote não vincula aprovação Client ao lote exato nem garante comprovante.",
    untilThen: "refuse_mixed_offer_operation",
  },
] as const;

export type GestaoSqlEffect = "select" | "insert" | "update" | "delete";

export type GestaoSqlBatchKind = "read_only" | "mixed_or_write";

export type GestaoSqlOperationState =
  | "aprovada"
  | "executando"
  | "concluida"
  | "resultado_desconhecido"
  | "cancelamento_solicitado"
  | "rollback_confirmado"
  | "cancelada";

export interface GestaoSqlExtensionNeed {
  readonly id: string;
  readonly method: GestaoF08Rpc;
  readonly available: false;
  readonly untilThen: "refuse" | "refuse_mixed_offer_operation";
}

export interface GestaoSqlPublication {
  readonly publicationId: string;
  readonly skillId: string;
  readonly sourceId: string;
  readonly agentId: string;
  readonly effect: GestaoSqlEffect;
  readonly grantedResources: readonly string[];
  readonly allowedParams: readonly string[];
  readonly adopted: false;
}

export interface GestaoSqlPolicy {
  readonly sourceId: string;
  readonly database: string;
  readonly revoked: boolean;
  readonly credentialFingerprint: string;
  readonly credentialVersion: number;
}

export interface GestaoSqlInspectResult {
  readonly kind: "inspecao";
  readonly method: "sql.describeSchema";
  readonly agentId: string;
  readonly sourceId: string;
  readonly adopted: false;
  readonly resources: readonly string[];
  readonly coverage: "granted_scope";
}

export interface GestaoSqlQueryResult {
  readonly kind: "consulta";
  readonly method: "sql.execute";
  readonly publicationId: string;
  readonly executionId: string;
  readonly truncated: boolean;
  readonly complete: boolean;
  readonly rows: number;
  readonly retry: false;
  readonly realEngineCertified: false;
}

export interface GestaoSqlBatchResult {
  readonly kind: "lote";
  readonly method: "sql.executeBatch";
  readonly batchKind: GestaoSqlBatchKind;
  readonly sent: boolean;
  readonly retry: false;
  readonly items: readonly {
    readonly publicationId: string;
    readonly success: boolean;
    readonly sent: boolean;
    readonly error: string | null;
  }[];
}

export interface GestaoSqlImportResult {
  readonly kind: "importacao";
  readonly method: "sql.bulkInsert";
  readonly sent: false;
  readonly retry: false;
  readonly extension: GestaoSqlExtensionNeed;
}

export interface GestaoSqlCancelResult {
  readonly kind: "cancelamento_consulta";
  readonly method: "sql.cancel";
  readonly requested: boolean;
  readonly confirmed: boolean;
  readonly retry: false;
}

export interface GestaoSqlOperationReceipt {
  readonly kind: "comprovante";
  readonly method: "sql.operation.get" | "sql.operation.execute" | "sql.operation.cancel";
  readonly operationId: string;
  readonly fingerprint: string;
  readonly state: GestaoSqlOperationState;
  readonly requested: boolean;
  readonly rollbackConfirmed: boolean;
  readonly reexecuted: false;
  readonly retry: false;
}

export const classifyBatchEffects = (effects: readonly GestaoSqlEffect[]): GestaoSqlBatchKind =>
  effects.some((effect) => effect !== "select") ? "mixed_or_write" : "read_only";

export const bulkInsertGuarantee = (atomicityProven: boolean): boolean => atomicityProven === true;

export const cancelUsesOriginalCredential = (
  originalFingerprint: string,
  currentFingerprint: string,
  rotated: boolean,
): boolean => !rotated && originalFingerprint === currentFingerprint && originalFingerprint !== "";
