import type { SessionAccount } from "./types";

export interface Link {
  id: string;
  hubClientId: string;
  version: number;
  status: "active";
}
export interface AccountGrant {
  id: string;
  accountLinkId: string;
  agentIds: string[];
  actions: string[];
  expiresAt: string;
}
export interface PersonaToken {
  id: string;
  name: string;
  version: number;
  expiresAt: string | null;
  grants: AccountGrant[];
}
export const grantActions = {
  preparar_acao: "Solicitar revisão de ações no navegador Client",
  consultar: "Consultar agentes e solicitações",
  solicitar: "Solicitar acesso aos agentes selecionados",
  reenviar: "Reenviar solicitações",
  solicitar_ids_novos: "Permitir solicitações para novos IDs fora da seleção nesta conta",
};
export type GrantAction = keyof typeof grantActions;
export const MAX_ACCOUNT_GRANTS = 10;

export function emptyScope() {
  return {
    actionKeys: [] as string[],
    actions: [] as GrantAction[],
    selected: [] as string[],
    manual: "",
    deadline: "",
  };
}

export function grantLimit(token: PersonaToken, now: number) {
  return Math.min(
    now + 30 * 86400000,
    token.expiresAt === null ? Infinity : Date.parse(token.expiresAt),
  );
}

export function validateScope(
  scope: ReturnType<typeof emptyScope>,
  token: PersonaToken,
  now: number,
) {
  const { actions, selected, manual, deadline } = scope;
  const agentIds = [...selected, ...manual.split(/[\s,;]+/u).filter(Boolean)].map((id) =>
    id.toLowerCase(),
  );
  if (
    !actions.includes("consultar") ||
    (actions.includes("solicitar_ids_novos") && !actions.includes("solicitar"))
  ) {
    return {
      error: "Selecione a consulta. Para incluir novos IDs, autorize também as solicitações.",
    };
  }
  if (
    agentIds.length < 1 ||
    agentIds.length > 100 ||
    new Set(agentIds).size !== agentIds.length ||
    !agentIds.every((id) =>
      /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/u.test(id),
    )
  ) {
    return { error: "Escolha de 1 a 100 agentes com UUIDs válidos, sem repetir IDs." };
  }
  if (actions.includes("preparar_acao") && !scope.actionKeys.length)
    return { error: "Escolha as ações que a IA poderá encaminhar para revisão." };
  const expiry = Date.parse(deadline);
  if (!(expiry > now && expiry <= grantLimit(token, now))) {
    return { error: "Informe uma validade futura de até 30 dias, respeitando o prazo do token." };
  }
  return {
    value: {
      ...(actions.includes("preparar_acao") ? { actionKeys: [...scope.actionKeys] } : {}),
      actions: [...actions],
      agentIds,
      expiresAt: new Date(expiry).toISOString(),
    },
  };
}

export function eligibleAccounts(
  links: Link[],
  accounts: readonly SessionAccount[],
  token: PersonaToken,
) {
  if (token.grants.length >= MAX_ACCOUNT_GRANTS) {
    return [];
  }
  return links.flatMap((link) => {
    if (link.status !== "active" || token.grants.some((grant) => grant.accountLinkId === link.id)) {
      return [];
    }
    const account = accounts.find(
      (item) => item.status === "active" && item.clientId === link.hubClientId,
    );
    return account ? [{ link, account }] : [];
  });
}
