/** F03 owner catalog, connected agents and detail. Owner ≠ Admin. */

export type GestaoCatalogoScope = "personal" | "global";

export type GestaoCatalogoStatus = "active" | "inactive";

export interface GestaoCatalogoSessao {
  readonly userId: string;
  readonly admin: boolean;
}

export interface GestaoAgenteProprio {
  readonly agentId: string;
  readonly name: string;
  readonly status: GestaoCatalogoStatus;
  readonly installationVersion: number;
}

export interface GestaoAgenteConectado {
  readonly agentId: string;
  readonly connectedAt: string;
  readonly lastSeenAt: string;
  readonly connectionObservedOnThisInstance: true;
}

export interface GestaoCatalogoItem {
  readonly agentId: string;
  readonly name: string;
  readonly status: GestaoCatalogoStatus;
  readonly connectionObservedOnThisInstance: boolean;
}

export interface GestaoCatalogoDetalhe extends GestaoCatalogoItem {
  readonly inactive: boolean;
}

export interface GestaoCatalogoPagina<T> {
  readonly items: readonly T[];
  readonly count: number;
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly scope: GestaoCatalogoScope;
  readonly cursor: string | null;
  readonly nextCursor: string | null;
}

export interface GestaoCatalogoFiltro {
  readonly scope: GestaoCatalogoScope;
  readonly search: string | null;
  readonly status: GestaoCatalogoStatus | null;
  readonly page: number;
  readonly pageSize: number;
  readonly cursor: string | null;
}

export const GESTAO_F03_PIN_GAPS = [
  "NO_F02_REST_ADAPTER",
  "NO_F01_CLIENT_AGENT_ACCESS",
  "NO_MCP_GESTAO_TOOLS",
  "NO_RECOVER_INSTALLATION",
  "NO_CONFERIR_PERSISTIDO",
  "NO_SUBSTITUTION_TOMBSTONE",
  "PRISMA_TWO_REPLICAS_NOT_AVAILABLE",
] as const;

export type GestaoF03PinGap = (typeof GESTAO_F03_PIN_GAPS)[number];
