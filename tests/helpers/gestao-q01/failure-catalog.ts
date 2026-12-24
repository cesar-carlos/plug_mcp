import { GESTAO_Q01_AGENTS, GESTAO_Q01_CLIENTS, GESTAO_Q01_USERS } from "./identities.js";

const CROSS_PROFILE_TARGET = "perfil client vs gestao";

export type GestaoQ01Profile =
  | "client"
  | "cadastro-manager"
  | "agent-owner"
  | "admin-global"
  | "admin-personal"
  | "pending-client"
  | "blocked-client"
  | "foreign-owner";

export interface GestaoQ01FailureCase {
  readonly id: string;
  readonly profile: GestaoQ01Profile;
  readonly scenario: "V01" | "V04" | "V05" | "V22" | "negative";
  readonly operation: string;
  readonly actor: string;
  readonly target: string;
  readonly expected: string;
  readonly simulatedUntil: string;
}

export const GESTAO_Q01_FAILURE_CATALOG: readonly GestaoQ01FailureCase[] = [
  {
    id: "Q01-N-CLIENT-OWNER-INBOX",
    profile: "client",
    scenario: "negative",
    operation: "GET /me/client-access-requests",
    actor: GESTAO_Q01_CLIENTS.filialSul.email,
    target: "caixa do proprietário",
    expected: "403 FORBIDDEN — Client não herda a caixa User",
    simulatedUntil: "H02/M03 autenticam a recusa no hub real",
  },
  {
    id: "Q01-N-CADASTRO-DECIDE-AGENT",
    profile: "cadastro-manager",
    scenario: "V05",
    operation: "POST /me/client-access-requests/{id}/approve",
    actor: GESTAO_Q01_USERS.cadastroManager.email,
    target: GESTAO_Q01_AGENTS.vendasOwned.id,
    expected: "403 — gestor do cadastro não decide agente alheio",
    simulatedUntil: "H01 separa papel de cadastro e AgentIdentity",
  },
  {
    id: "Q01-N-OWNER-FOREIGN-AGENT",
    profile: "agent-owner",
    scenario: "V05",
    operation: "POST /me/client-access-requests/{id}/approve",
    actor: GESTAO_Q01_USERS.agentOwner.email,
    target: GESTAO_Q01_AGENTS.vendasForeign.id,
    expected: "403 — pedido do agente alheio não aparece nem decide",
    simulatedUntil: "H02 filtra a caixa pelo proprietário atual",
  },
  {
    id: "Q01-N-PENDING-REQUEST",
    profile: "pending-client",
    scenario: "V04",
    operation: "POST /client/me/agents",
    actor: GESTAO_Q01_CLIENTS.pending.email,
    target: GESTAO_Q01_AGENTS.vendasOwned.id,
    expected: "recusa de pedido enquanto o cadastro Client permanece pendente",
    simulatedUntil: "F01 conclui o fluxo de cadastro; I01 orienta a espera",
  },
  {
    id: "Q01-N-BLOCKED-REQUEST",
    profile: "blocked-client",
    scenario: "V04",
    operation: "POST /client/me/agents",
    actor: GESTAO_Q01_CLIENTS.blocked.email,
    target: GESTAO_Q01_AGENTS.vendasOwned.id,
    expected: "403 FORBIDDEN imediato, sem e-mail",
    simulatedUntil: "hub real já recusa Client bloqueado; harness reproduz o caso",
  },
  {
    id: "Q01-N-AMBIGUOUS-VENDAS",
    profile: "client",
    scenario: "V04",
    operation: "POST /client/me/agents",
    actor: GESTAO_Q01_CLIENTS.matriz.email,
    target: "nome Vendas sem agentId",
    expected: "zero pedidos até a seleção explícita do ID",
    simulatedUntil: "W01/T01 perguntam Matriz ou Filial Sul e o ID",
  },
  {
    id: "Q01-N-INCOMPLETE-PAGE",
    profile: "client",
    scenario: "V04",
    operation: "GET /client/me/agent-access-requests",
    actor: GESTAO_Q01_CLIENTS.filialSul.email,
    target: "pageSize menor que o total",
    expected: "página incompleta não é ausência do pedido",
    simulatedUntil: "M03 interpreta requested sem somar subconjuntos",
  },
  {
    id: "Q01-N-DUPLICATE-BATCH",
    profile: "client",
    scenario: "V04",
    operation: "POST /client/me/agents",
    actor: GESTAO_Q01_CLIENTS.filialSul.email,
    target: "agentIds repetidos no lote",
    expected: "uma pendência por par; item duplicado não cria segundo e-mail",
    simulatedUntil: "H02 ordena locks e deduplica antes da mutação",
  },
  {
    id: "Q01-N-RETRY-CONTENT-CONFLICT",
    profile: "client",
    scenario: "V04",
    operation: "POST /client/me/agent-access-requests/{id}/retry",
    actor: GESTAO_Q01_CLIENTS.filialSul.email,
    target: "mesma chave, conteúdo diferente",
    expected: "409 conflito; sem novo efeito",
    simulatedUntil: "H02 versiona a intenção",
  },
  {
    id: "Q01-N-EXPIRED-THEN-DECIDE",
    profile: "agent-owner",
    scenario: "V05",
    operation: "sweep + POST approve",
    actor: GESTAO_Q01_USERS.agentOwner.email,
    target: "pedido vencido já selecionado",
    expected: "uma decisão da rodada vigente; código novo preservado se reabrir",
    simulatedUntil: "H02 pausa a varredura após o SELECT",
  },
  {
    id: "Q01-N-OLD-LINK",
    profile: "agent-owner",
    scenario: "V05",
    operation: "POST /client-access/approve",
    actor: "link de e-mail da rodada anterior",
    target: GESTAO_Q01_AGENTS.vendasOwned.id,
    expected: "410/409 da rodada antiga; rodada nova intacta",
    simulatedUntil: "H02 mapeia código à rodada",
  },
  {
    id: "Q01-N-CONCURRENT-DECISION",
    profile: "agent-owner",
    scenario: "V05",
    operation: "approve vs reject",
    actor: GESTAO_Q01_USERS.agentOwner.email,
    target: "mesmo requestId",
    expected: "uma transição; a oposta perde com conflito",
    simulatedUntil: "H02 transação única de decisão",
  },
  {
    id: "Q01-N-LOST-RESPONSE",
    profile: "client",
    scenario: "V05",
    operation: "consulta de tentativa após timeout",
    actor: GESTAO_Q01_CLIENTS.filialSul.email,
    target: "attemptId original",
    expected: "sem retry automático; conferir comprovante",
    simulatedUntil: "M03/W01 expõem GET de tentativa",
  },
  {
    id: "Q01-N-REPLICA-REVOKE",
    profile: "client",
    scenario: "V22",
    operation: "GET /client/me/agents após revogação em A",
    actor: GESTAO_Q01_CLIENTS.filialSul.email,
    target: "réplica B antes do TTL",
    expected: "acesso revogado não volta por cache da réplica B",
    simulatedUntil: "H01 revalida papel/vínculo na fonte autoritativa",
  },
  {
    id: "Q01-N-ADMIN-PERSONAL-METRICS",
    profile: "admin-personal",
    scenario: "V22",
    operation: "GET /metrics",
    actor: GESTAO_Q01_USERS.admin.email,
    target: "token pessoal do mesmo Admin",
    expected: "sem métricas globais; o token global continua distinto",
    simulatedUntil: "F09/H03 intersectam escopo por token",
  },
  {
    id: "Q01-N-OFFLINE-AGENT",
    profile: "client",
    scenario: "negative",
    operation: "GET /client/me/agents/{agentId}",
    actor: GESTAO_Q01_CLIENTS.filialSul.email,
    target: GESTAO_Q01_AGENTS.vendasOffline.id,
    expected: "isHubConnected false; acesso aprovado preservado",
    simulatedUntil: "agente controlável do harness",
  },
  {
    id: "Q01-N-CROSS-PROFILE-SESSION",
    profile: "client",
    scenario: "negative",
    operation: "cookie/sessão de Gestão em rota Client",
    actor: "mesmo navegador, dois perfis",
    target: CROSS_PROFILE_TARGET,
    expected: "sessões isoladas; resposta tardia descartada",
    simulatedUntil: "M02/W01 separam cookies por perfil",
  },
];

export const failuresForProfile = (profile: GestaoQ01Profile): readonly GestaoQ01FailureCase[] =>
  GESTAO_Q01_FAILURE_CATALOG.filter((item) => item.profile === profile);

export const failuresForScenario = (
  scenario: GestaoQ01FailureCase["scenario"],
): readonly GestaoQ01FailureCase[] =>
  GESTAO_Q01_FAILURE_CATALOG.filter((item) => item.scenario === scenario);
