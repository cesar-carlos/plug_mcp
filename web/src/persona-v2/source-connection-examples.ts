import type {
  ConnectionSimulationId,
  HolderContinuation,
  SimilarSource,
  SourceAttemptRecord,
  SourceConnectionContext,
  SourceConnectionPreview,
  SourcePreviewSummary,
} from "./source-connection";
import type { Source } from "./model";

export const SOURCE_CONNECTION_EXAMPLE_IDS = {
  persona: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
  matrizClient: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
  sulClient: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  vendasAgent: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
  vendasSource: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
  fiscalSource: "dddddddd-dddd-4ddd-8ddd-ddddddddddd2",
  attemptApproved: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
  attemptPending: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2",
  attemptWrong: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3",
  attemptRevoked: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4",
  attemptLost: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5",
  attemptExisting: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee6",
  attemptFiscal: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee7",
  previewRef: "preview-vendas-sul",
  continuationRef: "continue-sul-holder",
  vendasIdentity: "identity-vendas-sul",
  fiscalIdentity: "identity-fiscal-sul",
} as const;

const sulAccount = {
  accountRef: "account-filial-sul",
  accountLabel: "Filial Sul",
  expectedClientId: SOURCE_CONNECTION_EXAMPLE_IDS.sulClient,
} as const;

export const frozenSulContext: SourceConnectionContext = {
  personaId: SOURCE_CONNECTION_EXAMPLE_IDS.persona,
  personaName: "Matriz comercial",
  ...sulAccount,
  agentId: SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent,
  agentName: "Vendas",
  requestId: "request-vendas-sul",
  requestRevision: "rev-1",
  accessState: "approved",
  holderDistinct: true,
};

export const frozenPendingContext: SourceConnectionContext = {
  ...frozenSulContext,
  accessState: "pending",
};

export const frozenRevokedContext: SourceConnectionContext = {
  ...frozenSulContext,
  accessState: "revoked",
};

export const frozenVendasSummary: SourcePreviewSummary = {
  accountLabel: "Filial Sul",
  agentName: "Vendas",
  database: "vendas_sul",
  dialect: "mssql",
  environment: "produção",
  purpose: "Consulta de vendas da filial",
  physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.vendasIdentity,
  clientId: SOURCE_CONNECTION_EXAMPLE_IDS.sulClient,
};

export const frozenFiscalSummary: SourcePreviewSummary = {
  ...frozenVendasSummary,
  database: "fiscal_sul",
  purpose: "Consulta fiscal da filial",
  physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.fiscalIdentity,
};

export const frozenVendasSource: Source = {
  id: SOURCE_CONNECTION_EXAMPLE_IDS.vendasSource,
  name: "Vendas",
  purpose: frozenVendasSummary.purpose,
  dialect: "mssql",
  database: frozenVendasSummary.database,
  environment: frozenVendasSummary.environment,
  agentId: SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent,
  active: true,
  authorizationVersion: 1,
};

export const frozenFiscalSource: Source = {
  ...frozenVendasSource,
  id: SOURCE_CONNECTION_EXAMPLE_IDS.fiscalSource,
  name: "Fiscal",
  purpose: frozenFiscalSummary.purpose,
  database: frozenFiscalSummary.database,
};

export const frozenVendasSimilar: SimilarSource = {
  id: SOURCE_CONNECTION_EXAMPLE_IDS.vendasSource,
  name: frozenVendasSource.name,
  purpose: frozenVendasSource.purpose,
  database: frozenVendasSource.database,
  dialect: frozenVendasSource.dialect,
  environment: frozenVendasSource.environment,
  agentId: frozenVendasSource.agentId,
  accountLabel: "Filial Sul",
  physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.vendasIdentity,
  clientId: SOURCE_CONNECTION_EXAMPLE_IDS.sulClient,
};

export function frozenPreview(
  attemptId: string,
  summary: SourcePreviewSummary = frozenVendasSummary,
  similar: readonly SimilarSource[] = [],
): SourceConnectionPreview {
  return {
    attemptId,
    previewRef: SOURCE_CONNECTION_EXAMPLE_IDS.previewRef,
    revision: "preview-rev-1",
    expiresAt: "2026-12-22T21:30:00.000Z",
    summary,
    similar,
  };
}

export const frozenHolderContinuation: HolderContinuation = {
  continuationRef: SOURCE_CONNECTION_EXAMPLE_IDS.continuationRef,
  personaId: SOURCE_CONNECTION_EXAMPLE_IDS.persona,
  personaName: frozenSulContext.personaName,
  expectedAccountRef: sulAccount.accountRef,
  expectedAccountLabel: sulAccount.accountLabel,
  agentId: SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent,
  purpose: frozenVendasSummary.purpose,
  expiresAt: "2026-12-22T21:30:00.000Z",
};

export const frozenSimulationAttempts: Record<ConnectionSimulationId, SourceAttemptRecord> = {
  approved: {
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved,
    status: "saved",
    sourceId: SOURCE_CONNECTION_EXAMPLE_IDS.vendasSource,
    fonte: frozenVendasSource,
  },
  pending: {
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptPending,
    status: "pending",
  },
  wrong_account: {
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptWrong,
    status: "wrong_account",
    expectedAccountLabel: "Filial Sul",
    authenticatedAccountLabel: "Matriz",
  },
  revoked: {
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptRevoked,
    status: "revoked",
  },
  lost_response: {
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
    status: "uncertain",
  },
  existing: {
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptExisting,
    status: "existing",
    sourceId: SOURCE_CONNECTION_EXAMPLE_IDS.vendasSource,
    fonte: frozenVendasSource,
    preview: frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptExisting, frozenVendasSummary, [
      frozenVendasSimilar,
    ]),
  },
};

export const frozenSimulationContexts: Record<ConnectionSimulationId, SourceConnectionContext> = {
  approved: frozenSulContext,
  pending: frozenPendingContext,
  wrong_account: frozenSulContext,
  revoked: frozenRevokedContext,
  lost_response: frozenSulContext,
  existing: frozenSulContext,
};
