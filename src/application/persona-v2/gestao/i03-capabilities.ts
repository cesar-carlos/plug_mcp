import type { GestaoCapabilityRow } from "../../../domain/persona-v2/gestao/cobertura.js";

/**
 * External capabilities announced by the map. I03 does not invent a live REST adapter.
 * Isolated 5408 only presents the coverage surface itself.
 */
export const I03_ISOLATED_CAPABILITIES: readonly GestaoCapabilityRow[] = [
  {
    id: "i03_coverage_report",
    announced: "GET /api/i03/cobertura",
    status: "present",
    reason: "Superfície isolada 5408. Produção não monta este caminho.",
  },
  {
    id: "i03_health",
    announced: "GET /api/i03/health",
    status: "present",
    reason: "Health do compose isolado. Sem /management/*.",
  },
  {
    id: "management_http",
    announced: "/management/*",
    status: "not_mounted",
    reason: "Rotas propostas. Produção e I03 não montam /management/*.",
  },
  {
    id: "mcp_gestao",
    announced: "/mcp/gestao",
    status: "not_mounted",
    reason: "I03 não funde T02/M06. Recurso de gestão MCP permanece desmontado.",
  },
  {
    id: "oauth_gestao",
    announced: "/oauth/gestao",
    status: "not_mounted",
    reason: "OAuth de titular não entra no isolado 5408 nem em produção.",
  },
  {
    id: "live_hub_rest_adapter",
    announced: "adaptador REST vivo do hub",
    status: "not_mounted",
    reason: "I03 não inventa adaptador REST vivo. Pin H016 permanece intocado.",
  },
  {
    id: "h066_rpc_bridge",
    announced: "H066 POST /agents/commands",
    status: "not_mounted",
    reason: "Ponte RPC não montada neste compose. H066 não fecha.",
  },
  {
    id: "sql_livre",
    announced: "SQL livre no chat",
    status: "refused",
    reason: "Recusa explícita. F08 isolado também recusou; produção não despacha SQL livre.",
  },
  {
    id: "action_io_homologation",
    announced: "ENABLE_ACTION_IO_HOMOLOGATION",
    status: "refused",
    reason: "Flag permanece off. I03 não liga I/O de homologação.",
  },
  {
    id: "f01_public_signup",
    announced: "cadastro público F01",
    status: "not_mounted",
    reason: "Módulo F01 não foi fundido. Worktree separado.",
  },
  {
    id: "f07_actions",
    announced: "ações da instalação F07",
    status: "not_mounted",
    reason: "Adaptador F07 não montado. Socket vivo ausente.",
  },
  {
    id: "f08_sql_engines",
    announced: "motores SQL reais F08",
    status: "not_mounted",
    reason: "Motores reais adiados. Sem dispatch de produção.",
  },
  {
    id: "f10_windows_agent",
    announced: "recuperação Windows/plug_agente",
    status: "not_mounted",
    reason: "Cooperação do agente local indisponível. Skip ≠ pass.",
  },
];

export const I03_PRODUCTION_CAPABILITIES: readonly GestaoCapabilityRow[] =
  I03_ISOLATED_CAPABILITIES.map((row) =>
    row.status === "present"
      ? {
          ...row,
          status: "not_mounted" as const,
          reason: "Produção usa PRODUCTION_GESTAO_HOOKS = {}. Nenhuma superfície I03 sobe.",
        }
      : row,
  );

export const capabilitiesByStatus = (
  rows: readonly GestaoCapabilityRow[],
  status: GestaoCapabilityRow["status"],
): readonly GestaoCapabilityRow[] => rows.filter((row) => row.status === status);
