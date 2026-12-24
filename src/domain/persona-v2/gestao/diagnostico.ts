/** F04 diagnosis, live profile and typed H066 transport. F07/F08 adapters stay stubbed. */

export const GESTAO_F04_AUTHORIZED_RPC = [
  "agent.getHealth",
  "agent.getProfile",
  "rpc.discover",
] as const;

export type GestaoF04AuthorizedRpc = (typeof GESTAO_F04_AUTHORIZED_RPC)[number];

export const GESTAO_F04_F07_RPC = [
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

export const GESTAO_F04_F08_RPC = [
  "sql.describeSchema",
  "sql.bulkInsert",
  "sql.cancel",
  "sql.execute",
  "sql.executeBatch",
  "sql.operation.execute",
  "sql.operation.get",
  "sql.operation.cancel",
] as const;

export const GESTAO_F04_M04_RPC = ["client_token.getPolicy", "sql.describeSource"] as const;

export const GESTAO_F04_STUB_RPC = [
  ...GESTAO_F04_F07_RPC,
  ...GESTAO_F04_F08_RPC,
  ...GESTAO_F04_M04_RPC,
] as const;

export type GestaoF04StubSlice = "F07" | "F08" | "M04";

export const GESTAO_F04_PIN_GAPS = [
  "NO_F02_REST_ADAPTER",
  "NO_F03_CATALOG_IN_PRODUCTION",
  "NO_MCP_GESTAO_TOOLS",
  "PRISMA_TWO_REPLICAS_NOT_AVAILABLE",
  "GET_HEALTH_ALIASES_READY_ON_PIN",
  "ENABLE_ACTION_IO_HOMOLOGATION_OFF",
  "H066_CLOSED_ONLY_IN_I03",
] as const;

export type GestaoF04PinGap = (typeof GESTAO_F04_PIN_GAPS)[number];

export type GestaoDiagnosticoEtapa =
  "conectividade" | "processo" | "redis" | "prontidao" | "estado_geral";

export type GestaoDiagnosticoOrigem = "hub" | "agente";

export type GestaoRedisMotivo = "skipped" | "disconnected" | "circuit_open" | "ok";

export interface GestaoDiagnosticoHub {
  readonly kind: GestaoDiagnosticoEtapa;
  readonly origem: "hub";
  readonly httpStatus: 200 | 503;
  readonly available: boolean;
  readonly impliesReady: false;
  readonly impliesAgent: false;
  readonly checkedAt: string;
  readonly redisReason: GestaoRedisMotivo | null;
  readonly summary: string;
}

export interface GestaoPerfilVivo {
  readonly kind: "perfil_vivo";
  readonly origem: "agente";
  readonly catalogConsulted: false;
  readonly agentId: string;
  readonly profile: Readonly<Record<string, unknown>>;
  readonly profileVersion: number | null;
  readonly installationVersion: number | null;
}

export interface GestaoSaudeAgente {
  readonly kind: "saude_agente";
  readonly origem: "agente";
  readonly hubAvailable: boolean;
  readonly agentReachable: boolean;
  readonly agentId: string;
  readonly snapshot: Readonly<Record<string, unknown>> | null;
}

export interface GestaoCapacidadeSessao {
  readonly kind: "descoberta";
  readonly origem: "agente";
  readonly agentId: string;
  readonly apiVersion: string;
  readonly methods: readonly GestaoF04AuthorizedRpc[];
  readonly actionIoHomologation: false;
  readonly catalogVersion: null;
}

export interface GestaoComandoItem {
  readonly id: string | number | null;
  readonly method: string;
  readonly success: boolean;
  readonly origem: GestaoDiagnosticoOrigem;
  readonly error: {
    readonly code: string;
    readonly slice: GestaoF04StubSlice | null;
    readonly message: string;
  } | null;
  readonly result: unknown;
}

export interface GestaoComandoLote {
  readonly kind: "comando_lote";
  readonly agentId: string;
  readonly httpStatus: 200;
  readonly executionProven: boolean;
  readonly notificationAccepted: false;
  readonly apiVersion: string | null;
  readonly items: readonly GestaoComandoItem[];
}

export const GESTAO_F04_PERSONAL_PROFILE_KEYS = [
  "email",
  "celular",
  "phone",
  "telephone",
  "mobile",
  "cpf",
  "cnpj",
  "document",
  "thumbnail",
  "photo",
  "avatar",
  "address",
  "ownerEmail",
  "ownerName",
  "personName",
  "firstName",
  "lastName",
  "fullName",
] as const;
