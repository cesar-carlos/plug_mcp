import type { H03GrantActionV1 } from "./h03-contract.js";

export const H03_GRANT_ACTIONS = [
  "consultar",
  "primeiro_pedido_selecionados",
  "primeiro_pedido_novo_id",
  "reenviar",
  "reabrir",
  "preparar_decisao",
  "consultar_clientes",
  "consultar_vinculos",
] as const satisfies readonly H03GrantActionV1[];

export const isGrantAction = (action: string): action is H03GrantActionV1 =>
  (H03_GRANT_ACTIONS as readonly string[]).includes(action);

export const allowsNewAgentIds = (actions: readonly string[]): boolean =>
  actions.includes("primeiro_pedido_novo_id");

export const normalizeGrantActions = (actions: readonly string[]): readonly H03GrantActionV1[] => {
  const unique = new Set<H03GrantActionV1>();
  for (const action of actions) {
    if (isGrantAction(action)) {
      unique.add(action);
    }
  }
  return H03_GRANT_ACTIONS.filter((known) => unique.has(known));
};
