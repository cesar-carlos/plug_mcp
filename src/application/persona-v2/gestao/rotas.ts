/** Proposed MCP and hub routes for wave 1. None of these are mounted by P00. */

export const GESTAO_MCP_ROTAS = {
  clienteLogin: "POST /api/admin/login",
  gestaoLogin: "POST /api/gestao/login",
  gestaoSessao: "GET /api/gestao/sessao",
  gestaoLogout: "POST /api/gestao/logout",
  contasAutenticar: "POST /api/admin/contas/autenticar",
  contas: "GET /api/admin/contas",
  pedidosCliente: "GET /api/admin/contas/{conta}/pedidos",
  agentesCliente: "GET /api/admin/contas/{conta}/agentes",
  pedidosGestao: "GET /api/gestao/pedidos",
  decisaoGestao: "POST /api/gestao/pedidos/{id}/decisao",
  tentativaCliente: "GET /api/admin/contas/{conta}/tentativas/{id}",
  tentativaGestao: "GET /api/gestao/tentativas/{id}",
  verificarFonte: "POST /api/admin/personas/{id}/fontes/verificar",
  mcpGestao: "/mcp/gestao",
  mcpGestaoChatgpt: "/mcp/gestao/chatgpt",
} as const;

export const GESTAO_HUB_REUSO_PRIMEIRA_ONDA = [
  "POST /client-auth/login",
  "POST /client-auth/refresh",
  "POST /client-auth/logout",
  "GET /client-auth/me",
  "POST /auth/login",
  "POST /auth/refresh",
  "POST /auth/logout",
  "GET /auth/me",
] as const;

export const GESTAO_HUB_PROPOSTAS = [
  "POST /management/access-requests",
  "POST /management/access-requests/{id}/retry",
  "POST /management/access-requests/{id}/decision",
  "GET /management/attempts/{id}",
  "GET /management/agents",
  "GET /management/access-requests",
  "POST /client-auth/management-grants",
  "GET /client-auth/management-grants",
  "DELETE /client-auth/management-grants/{id}",
  "POST /auth/management-grants",
  "GET /auth/management-grants",
  "DELETE /auth/management-grants/{id}",
] as const;

export const GESTAO_PREFIXOS = {
  hubApi: "/api/v1",
  mcpPublico: "/api/publico",
  mcpCliente: "/api/admin",
  mcpGestao: "/api/gestao",
  oauthScope: "se7e:gestao",
  oauthResource: "gestao",
} as const;

export const GESTAO_MCP_ROTAS_F01 = {
  cadastroCliente: "POST /api/publico/cadastro/cliente",
  statusCliente: "GET /api/publico/cadastro/cliente/status",
  reenviarCliente: "POST /api/publico/cadastro/cliente/reenviar",
  revisaoCliente: "GET /api/publico/cadastro/cliente/revisao",
  aprovarCliente: "POST /api/publico/cadastro/cliente/aprovar",
  recusarCliente: "POST /api/publico/cadastro/cliente/recusar",
  cadastroUser: "POST /api/publico/cadastro/user",
  statusUser: "GET /api/publico/cadastro/user/status",
  reenviarUser: "POST /api/publico/cadastro/user/reenviar",
  revisaoUser: "GET /api/publico/cadastro/user/revisao",
  aprovarUser: "POST /api/publico/cadastro/user/aprovar",
  recusarUser: "POST /api/publico/cadastro/user/recusar",
  recuperarCliente: "POST /api/publico/recuperacao/cliente",
  recuperarClienteStatus: "GET /api/publico/recuperacao/cliente/status",
  recuperarClienteRevisao: "GET /api/publico/recuperacao/cliente/revisao",
  recuperarClienteRedefinir: "POST /api/publico/recuperacao/cliente/redefinir",
  emailRevisaoCliente: "GET /publico/cadastro/cliente/revisao",
  emailRevisaoUser: "GET /publico/cadastro/user/revisao",
  emailRecuperacaoCliente: "GET /publico/recuperacao/cliente/revisao",
  perfilCliente: "PATCH /api/admin/perfil",
  senhaCliente: "PATCH /api/admin/senha",
  fotoCliente: "POST /api/admin/foto",
  perfilGestao: "PATCH /api/gestao/perfil",
  senhaGestao: "PATCH /api/gestao/senha",
  clientesGestao: "GET /api/gestao/clientes",
} as const;

export const GESTAO_MCP_ROTAS_F02 = {
  impacto: "POST /api/admin/acessos/impacto",
  sair: "POST /api/admin/acessos/sair",
  sairLote: "POST /api/admin/acessos/sair-lote",
  sairConferir: "POST /api/admin/acessos/sair/conferir",
  credencialHubConsultar: "POST /api/admin/acessos/credencial-hub/consultar",
  credencialHubAlterar: "PUT /api/admin/acessos/credencial-hub",
  clientesDoAgente: "GET /api/gestao/agentes/{agentId}/clientes",
  revogarAcesso: "POST /api/gestao/agentes/{agentId}/clientes/{clientId}/revogar",
  rotacionarFonte: "POST /api/admin/personas/{id}/fontes/{fonteId}/rotacionar",
  recuperarFonte: "POST /api/admin/personas/{id}/fontes/{fonteId}/recuperar",
  substituirFonte: "POST /api/admin/personas/{id}/fontes/{fonteId}/substituir",
  excluirFonte: "POST /api/admin/personas/{id}/fontes/{fonteId}/excluir",
} as const;

export const GESTAO_MCP_ROTAS_F04 = {
  ping: "GET /api/gestao/diagnostico/ping",
  live: "GET /api/gestao/diagnostico/live",
  redis: "GET /api/gestao/diagnostico/redis",
  ready: "GET /api/gestao/diagnostico/ready",
  saude: "GET /api/gestao/diagnostico/saude",
  comandos: "POST /api/gestao/diagnostico/comandos",
  descobrir: "POST /api/gestao/diagnostico/descobrir",
  saudeAgente: "POST /api/gestao/diagnostico/saude-agente",
  perfilVivo: "POST /api/gestao/diagnostico/perfil-vivo",
} as const;

export const GESTAO_HUB_ROTAS_F05 = {
  offlineAuthorization: "POST /client/me/pwa/offline-authorization",
  pushKey: "GET /client/me/pwa/push-key",
  subscribe: "PUT /client/me/pwa/subscriptions/{installationId}",
  unsubscribe: "DELETE /client/me/pwa/subscriptions/{installationId}",
} as const;

export const GESTAO_MCP_ROTAS_F05 = {
  leituraLocal: "POST /api/admin/dispositivos/leitura-local",
  leituraLocalEstado: "GET /api/admin/dispositivos/leitura-local",
  recusarConsulta: "POST /api/admin/dispositivos/consulta",
  recusarEfeito: "POST /api/admin/dispositivos/efeito",
  pushKey: "GET /api/admin/dispositivos/push-key",
  inscrever: "PUT /api/admin/dispositivos/inscricoes/{installationId}",
  desinscrever: "DELETE /api/admin/dispositivos/inscricoes/{installationId}",
  abrirNotificacao: "POST /api/admin/dispositivos/notificacao/abrir",
  trocarConta: "POST /api/admin/dispositivos/conta/trocar",
} as const;

export const GESTAO_MCP_ROTAS_F06 = {
  previa: "POST /api/admin/eventos/previa",
  lerPrevia: "GET /api/admin/eventos/previa/{reviewId}",
  publicar: "POST /api/admin/eventos/publicar",
  conferir: "POST /api/admin/eventos/conferir",
  health: "GET /api/f06/health",
} as const;

export const GESTAO_MCP_ROTAS_F07 = {
  health: "GET /api/f07/health",
  descobrir: "POST /api/gestao/acoes/descobrir",
  catalogo: "POST /api/gestao/acoes/catalogo",
  validar: "POST /api/gestao/acoes/validar",
  executar: "POST /api/gestao/acoes/executar",
  acompanhar: "POST /api/gestao/acoes/acompanhar",
  cancelar: "POST /api/gestao/acoes/cancelar",
  conciliar: "POST /api/gestao/acoes/conciliar",
  entrada: "POST /api/gestao/acoes/entrada",
  fecharEntrada: "POST /api/gestao/acoes/fechar-entrada",
  estadoEntrada: "POST /api/gestao/acoes/estado-entrada",
  saida: "POST /api/gestao/acoes/saida",
  comandos: "POST /api/gestao/acoes/comandos",
} as const;

export const GESTAO_MCP_ROTAS_F08 = {
  inspecionar: "POST /api/gestao/sql/inspecionar",
  consultar: "POST /api/gestao/sql/consultar",
  lotePrevia: "POST /api/gestao/sql/lote/previa",
  lote: "POST /api/gestao/sql/lote",
  importar: "POST /api/gestao/sql/importar",
  cancelar: "POST /api/gestao/sql/cancelar",
  operacaoExecutar: "POST /api/gestao/sql/operacao/executar",
  operacaoComprovante: "POST /api/gestao/sql/operacao/comprovante",
  operacaoCancelar: "POST /api/gestao/sql/operacao/cancelar",
  health: "GET /api/f08/health",
} as const;

export const GESTAO_MCP_ROTAS_F09 = {
  agentesDoUsuario: "GET /api/gestao/usuarios/{userId}/agentes",
  impactoCatalogo: "GET /api/gestao/catalogo/{agentId}/impacto",
  desativarCatalogo: "POST /api/gestao/catalogo/{agentId}/desativar",
  previaStatus: "POST /api/gestao/usuarios/{id}/status/previa",
  confirmarStatus: "POST /api/gestao/usuarios/{id}/status",
  metricas: "GET /api/gestao/metricas",
  health: "GET /api/f09/health",
} as const;

export const GESTAO_HUB_ROTAS_F09 = {
  agentesDoUsuario: "GET /users/{userId}/agents",
  desativarCatalogo: "DELETE /agents/catalog/{agentId}",
  statusUsuario: "PATCH /admin/users/{id}/status",
  metricas: "GET /metrics",
} as const;

export const GESTAO_MCP_ROTAS_F10 = {
  continuar: "POST /api/gestao/agentes/{agentId}/recuperacao/continuar",
  recuperarInstalacao: "POST /api/gestao/agentes/{agentId}/recuperar-instalacao",
  conferirRecuperacao: "GET /api/gestao/agentes/{agentId}/recuperacao/{continuationId}",
  loginInstalacao: "POST /api/gestao/instalacao/login",
  registroInstalacao: "GET /api/gestao/instalacao/{agentId}/registro",
  perfilInstalacao: "PATCH /api/gestao/instalacao/{agentId}/perfil",
} as const;

export const GESTAO_F02_RECUPERAR_FONTE =
  "POST /api/admin/personas/{id}/fontes/{fonteId}/recuperar" as const;

export const GESTAO_MCP_ROTAS_I03 = {
  health: "GET /api/i03/health",
  cobertura: "GET /api/i03/cobertura",
  capacidades: "GET /api/i03/capacidades",
  atualizacaoRetorno: "GET /api/i03/atualizacao-retorno",
} as const;
