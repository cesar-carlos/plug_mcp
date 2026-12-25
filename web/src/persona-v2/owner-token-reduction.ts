import type { OwnerTokenSelection, OwnerTokenSummary } from "./use-gestao-permissions";

import { clientLabels } from "./gestao-permissions";
export { clientLabels };
export function onlyClientRecords(actions: readonly string[]): boolean {
  return (
    actions.length > 0 &&
    actions.every((action) =>
      ["listar_meus_clientes", "consultar_meu_cliente", "preparar_manutencao_cliente"].includes(
        action,
      ),
    )
  );
}
export function validClientActions(actions: readonly string[]): boolean {
  return (
    (!actions.includes("preparar_manutencao_cliente") ||
      actions.includes("consultar_meu_cliente")) &&
    (!actions.includes("preparar_revogacao_acesso") ||
      actions.includes("listar_clientes_do_agente"))
  );
}
export function validOwnerActions(actions: readonly string[]): boolean {
  return (
    validClientActions(actions) &&
    actions.every(
      (action) => !directoryReads[action] || actions.includes(directoryReads[action]),
    ) &&
    (!actions.includes("preparar_decisao_de_acesso") ||
      actions.includes("listar_solicitacoes_recebidas"))
  );
}

export const directoryReads: Readonly<Record<string, string>> = {
  preparar_decisao_cadastro: "consultar_diretorio_global",
  preparar_transferencia_agente: "consultar_diretorio_global",
  preparar_reativacao_agente: "consultar_diretorio_global",
  preparar_revogacao_dispositivo: "listar_dispositivos_globais",
};
export const hasDirectoryAccess = (actions: readonly string[]) =>
  actions.some((action) =>
    [
      "consultar_diretorio_global",
      "consultar_auditoria_global",
      "listar_dispositivos_globais",
    ].includes(action),
  );

export const globalLabels: Record<string, string> = {
  consultar_catalogo_global: "Consultar catálogo global dos agentes selecionados",
  listar_agentes_de_usuario: "Consultar os agentes selecionados por usuário",
  preparar_status_usuario: "Preparar bloqueio ou reativação de qualquer outro usuário",
  preparar_desativacao_agente: "Preparar inativação dos agentes selecionados",
  consultar_metricas_do_hub: "Consultar resumo global de autenticação",
  consultar_diretorio_global:
    "Consultar usuários, clientes, cadastros pendentes e agentes selecionados",
  preparar_decisao_cadastro: "Preparar aprovação ou recusa de cadastros de usuário",
  preparar_transferencia_agente: "Preparar transferência de agentes selecionados",
  preparar_reativacao_agente: "Preparar reativação de agentes selecionados",
  consultar_auditoria_global: "Consultar metadados de auditoria",
  listar_dispositivos_globais: "Consultar inscrições de notificações dos clientes",
  preparar_revogacao_dispositivo: "Preparar revogação de uma inscrição de notificações",
};
export function ownerReadLabel(action: string): string | undefined {
  if (Object.hasOwn(clientLabels, action)) return clientLabels[action as keyof typeof clientLabels];
  if (Object.hasOwn(globalLabels, action)) return globalLabels[action];
  if (action === "preparar_decisao_de_acesso") return "Preparar decisão de acesso";
  if (action === "listar_meus_agentes") return "Listar meus agentes";
  if (action === "listar_solicitacoes_recebidas") return "Listar solicitações recebidas";
}

export function canRotateToken(token: OwnerTokenSummary): boolean {
  const { actions = [], agentIds = [], authorizationVersion = 0 } = token;
  return (
    token.revokedAt === null &&
    !!token.expiresAt &&
    Date.parse(token.expiresAt) > Date.now() &&
    Number.isSafeInteger(authorizationVersion) &&
    authorizationVersion > 0 &&
    actions.length > 0 &&
    actions.every(ownerReadLabel) &&
    validOwnerActions(actions) &&
    (agentIds.length > 0 || onlyClientRecords(actions))
  );
}
export function canReduceToken(token: OwnerTokenSummary): boolean {
  return (
    canRotateToken(token) &&
    ((token.actions?.length ?? 0) > 1 ||
      (token.agentIds?.length ?? 0) > (onlyClientRecords(token.actions ?? []) ? 0 : 1))
  );
}

function subset(selected: string[], allowed: readonly string[]): boolean {
  return (
    selected.length > 0 &&
    new Set(selected).size === selected.length &&
    selected.every((value) => allowed.includes(value))
  );
}

export function validReduction(token: OwnerTokenSummary, selection: OwnerTokenSelection): boolean {
  const { actions = [], agentIds = [] } = token;
  return (
    canReduceToken(token) &&
    validOwnerActions(selection.actions) &&
    subset(selection.actions, actions) &&
    (subset(selection.agentIds, agentIds) ||
      (selection.agentIds.length === 0 && onlyClientRecords(selection.actions))) &&
    (selection.actions.length < actions.length || selection.agentIds.length < agentIds.length)
  );
}
