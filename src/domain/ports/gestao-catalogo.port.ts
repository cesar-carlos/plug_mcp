import type {
  GestaoAgenteConectado,
  GestaoAgenteProprio,
  GestaoCatalogoDetalhe,
  GestaoCatalogoFiltro,
  GestaoCatalogoItem,
  GestaoCatalogoScope,
  GestaoCatalogoSessao,
} from "../persona-v2/gestao/catalogo.js";

export interface GestaoCatalogoHubPort {
  resolveSession(accessToken: string): Promise<GestaoCatalogoSessao | null>;
  listOwnedAgents(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<{ readonly items: readonly GestaoAgenteProprio[]; readonly total: number }>;
  listCatalog(
    userId: string,
    scope: GestaoCatalogoScope,
    filter: Omit<GestaoCatalogoFiltro, "cursor" | "scope">,
  ): Promise<{ readonly items: readonly GestaoCatalogoItem[]; readonly total: number }>;
  getCatalogAgent(
    userId: string,
    scope: GestaoCatalogoScope,
    agentId: string,
  ): Promise<GestaoCatalogoDetalhe | "forbidden" | "missing">;
  listConnected(
    userId: string,
    scope: GestaoCatalogoScope,
    page: number,
    pageSize: number,
  ): Promise<{ readonly items: readonly GestaoAgenteConectado[]; readonly total: number }>;
}
