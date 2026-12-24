/** F07 authorized installation actions. F04 transport is discovery/refusal only. */

export const GESTAO_F07_PORT = 5358 as const;

export const GESTAO_F07_MAX_COMMANDS = 32;
export const GESTAO_F07_INPUT_BLOCK_BYTES = 64 * 1024;
export const GESTAO_F07_OUTPUT_PAGE_BYTES = 256 * 1024;
export const GESTAO_F07_CATALOG_PAGE_MAX = 50;
export const GESTAO_F07_LONG_WAIT_MS = 15 * 60 * 1000;

export const GESTAO_F07_AUTHORIZED_RPC = [
  "agent.action.run",
  "agent.action.validateRun",
  "agent.action.cancel",
  "agent.action.getExecution",
  "agent.action.sendInput",
  "agent.action.closeInput",
  "agent.action.getInputStatus",
  "agent.action.readIo",
  "agent.action.listAvailable",
  "agent.action.findExecution",
] as const;

export type GestaoF07AuthorizedRpc = (typeof GESTAO_F07_AUTHORIZED_RPC)[number];

/** R023 is the live-session discovery reused from F04 typed transport. */
export const GESTAO_F07_TRANSPORT_RPC = ["rpc.discover"] as const;

/** R001/R002 belong to F04; F07 refuses them as discovery/diagnosis. */
export const GESTAO_F07_F04_RPC = ["agent.getHealth", "agent.getProfile"] as const;

export const GESTAO_F07_F08_RPC = [
  "sql.describeSchema",
  "sql.bulkInsert",
  "sql.cancel",
  "sql.execute",
  "sql.executeBatch",
  "sql.operation.execute",
  "sql.operation.get",
  "sql.operation.cancel",
] as const;

export const GESTAO_F07_IO_RPC = [
  "agent.action.sendInput",
  "agent.action.closeInput",
  "agent.action.getInputStatus",
  "agent.action.readIo",
  "agent.action.listAvailable",
  "agent.action.findExecution",
] as const;

export type GestaoF07StubSlice = "F04" | "F08" | "I03";

export const GESTAO_F07_PIN_GAPS = [
  "NO_LIVE_AGENT_SOCKET",
  "ENABLE_ACTION_IO_HOMOLOGATION_OFF",
  "NO_F02_REST_ADAPTER",
  "NO_F03_CATALOG_IN_PRODUCTION",
  "NO_MCP_GESTAO_TOOLS",
  "NO_F04_IN_PRODUCTION",
  "H066_CLOSED_ONLY_IN_I03",
  "SAFE_EXECUTION_NOT_GUARANTEED_WITHOUT_AGENT",
] as const;

export type GestaoF07PinGap = (typeof GESTAO_F07_PIN_GAPS)[number];

export type GestaoAcaoStatus =
  "running" | "cancel_requested" | "cancelled" | "completed" | "unavailable";

export interface GestaoAcaoPublicada {
  readonly actionId: string;
  readonly published: true;
  readonly ioEligible: false | true;
  readonly granted: boolean;
}

export interface GestaoCapacidadeSessao {
  readonly kind: "descoberta";
  readonly origem: "agente" | "hub";
  readonly agentId: string;
  readonly apiVersion: string;
  readonly methods: readonly ("rpc.discover" | GestaoF07AuthorizedRpc)[];
  readonly actionIoHomologation: boolean;
  readonly catalogVersion: 1 | null;
  readonly bilateralCatalog: boolean;
}

export interface GestaoComandoItem {
  readonly id: string | number | null;
  readonly method: string;
  readonly success: boolean;
  readonly origem: "hub" | "agente" | "adaptador";
  readonly error: {
    readonly code: string;
    readonly slice: GestaoF07StubSlice | "F07" | null;
    readonly message: string;
    readonly pending: boolean;
  } | null;
  readonly result: unknown;
}

export interface GestaoComandoLote {
  readonly kind: "comando_lote";
  readonly agentId: string;
  readonly httpStatus: 200;
  readonly executionProven: boolean;
  readonly notificationAccepted: false;
  readonly actionIoHomologation: boolean;
  readonly apiVersion: string | null;
  readonly items: readonly GestaoComandoItem[];
}

export interface GestaoValidacaoAcao {
  readonly kind: "validacao";
  readonly actionId: string;
  readonly valid: boolean;
  readonly started: false;
  readonly approved: false;
  readonly ioRequested: boolean;
  readonly ioAuthorized: false | true;
}

export interface GestaoExecucaoAcao {
  readonly kind: "execucao";
  readonly executionId: string;
  readonly actionId: string;
  readonly consumerId: string;
  readonly clientId: string;
  readonly agentId: string;
  readonly intentKey: string;
  readonly status: GestaoAcaoStatus;
  readonly cancelRequested: boolean;
  readonly cancelConfirmed: boolean;
  readonly executionProven: boolean;
  readonly receipt: Readonly<Record<string, unknown>> | null;
}

export interface GestaoCatalogoAcao {
  readonly kind: "catalogo";
  readonly bilateralCatalog: boolean;
  readonly actionIoHomologation: boolean;
  readonly ioEligibilityInferred: false;
  readonly nextCursor: string | null;
  readonly actions: readonly GestaoAcaoPublicada[];
}

export interface GestaoConciliacaoAcao {
  readonly kind: "conciliacao";
  readonly found: boolean;
  readonly retryAuthorized: false;
  readonly execution: GestaoExecucaoAcao | null;
}

export interface GestaoEntradaAcao {
  readonly kind: "entrada";
  readonly executionId: string;
  readonly messageId: string;
  readonly sequence: number;
  readonly closed: boolean;
  readonly accepted: boolean;
}

export interface GestaoEstadoEntrada {
  readonly kind: "estado_entrada";
  readonly executionId: string;
  readonly messageId: string;
  readonly lastSequence: number | null;
  readonly closed: boolean;
  readonly contentRecovered: false;
}

export interface GestaoSaidaAcao {
  readonly kind: "saida";
  readonly executionId: string;
  readonly afterSequence: number;
  readonly nextSequence: number;
  readonly complete: boolean;
  readonly processEnded: boolean;
  readonly captureComplete: boolean;
  readonly expired: boolean;
  readonly gap: boolean;
  readonly bytes: number;
}
