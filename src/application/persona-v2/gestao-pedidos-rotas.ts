/** Console routes W01 consumes. P00 does not mount them. */

export const GESTAO_PEDIDOS_ROTAS = {
  agentesCliente: "GET /api/admin/contas/{conta}/agentes",
  pedidosCliente: "GET /api/admin/contas/{conta}/pedidos",
  solicitarCliente: "POST /api/admin/contas/{conta}/pedidos",
  reenviarCliente: "POST /api/admin/contas/{conta}/pedidos/{id}/reenviar",
  tentativaCliente: "GET /api/admin/contas/{conta}/tentativas/{id}",
  pedidosGestao: "GET /api/gestao/pedidos",
  decisaoGestao: "POST /api/gestao/pedidos/{id}/decisao",
  tentativaGestao: "GET /api/gestao/tentativas/{id}",
  revisaoPublica: "GET /api/gestao/revisao-acesso",
  statusPublico: "GET /api/gestao/revisao-acesso/status",
  decisaoPublica: "POST /api/gestao/revisao-acesso/decisao",
} as const;

export const GESTAO_PEDIDOS_PATHS = {
  agentes: (accountRef: string): string => `/api/admin/contas/${accountRef}/agentes`,
  pedidos: (accountRef: string): string => `/api/admin/contas/${accountRef}/pedidos`,
  reenviar: (accountRef: string, requestId: string): string =>
    `/api/admin/contas/${accountRef}/pedidos/${requestId}/reenviar`,
  tentativaCliente: (accountRef: string, attemptId: string): string =>
    `/api/admin/contas/${accountRef}/tentativas/${attemptId}`,
  inbox: "/api/gestao/pedidos",
  decisao: (requestId: string): string => `/api/gestao/pedidos/${requestId}/decisao`,
  tentativaGestao: (attemptId: string): string => `/api/gestao/tentativas/${attemptId}`,
  revisao: "/api/gestao/revisao-acesso",
  revisaoStatus: "/api/gestao/revisao-acesso/status",
  revisaoDecisao: "/api/gestao/revisao-acesso/decisao",
} as const;
