export type GestaoCanalIa =
  "Consultar" | "Solicitar" | "Confirmar" | "Protegido" | "Assistir" | "Executar";

export type GestaoHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type GestaoRpcPresence = "1 e 2" | "2" | null;

export interface GestaoOperacaoHttp {
  readonly kind: "http";
  readonly id: string;
  readonly method: GestaoHttpMethod;
  readonly path: string;
  readonly executor: string;
  readonly tarefa: string;
  readonly caso: string;
  readonly canalIa: GestaoCanalIa;
  readonly restContract: boolean;
  readonly resultado: string;
}

export interface GestaoOperacaoRpc {
  readonly kind: "rpc";
  readonly id: string;
  readonly method: string;
  readonly path: "POST /agents/commands";
  readonly executor: string;
  readonly tarefa: string;
  readonly caso: string;
  readonly canalIa: GestaoCanalIa;
  readonly rpc: Exclude<GestaoRpcPresence, null>;
  readonly resultado: string;
}

export type GestaoOperacao = GestaoOperacaoHttp | GestaoOperacaoRpc;

export interface GestaoDivergencia {
  readonly code: string;
  readonly summary: string;
}

export interface GestaoInventario {
  readonly version: string;
  readonly source: "docs/features/gestao-plug-server/api.md";
  readonly analysis: {
    readonly mcp: string;
    readonly hub: string;
    readonly publicOpenApiSha256: string;
    readonly executionPin: string;
  };
  readonly observed: {
    readonly mcpHead: string | null;
    readonly hubHead: string | null;
    readonly publicOpenApiSha256: string;
    readonly checkoutOpenApiSha256: string | null;
    readonly managementRef: string | null;
    readonly managementRefStatus: "provisional" | "reviewed";
  };
  readonly http: readonly GestaoOperacaoHttp[];
  readonly rpc: readonly GestaoOperacaoRpc[];
  readonly divergences: readonly GestaoDivergencia[];
}
