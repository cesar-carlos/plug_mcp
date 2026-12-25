import { z } from "zod";

export const ownerClientActions = [
  "listar_meus_clientes",
  "consultar_meu_cliente",
  "listar_clientes_do_agente",
  "preparar_manutencao_cliente",
  "preparar_revogacao_acesso",
] as const;
export type OwnerClientAction = (typeof ownerClientActions)[number];
export const ownerClientAction = (name: string): name is OwnerClientAction =>
  ownerClientActions.some((action) => action === name);
export const ownerClientPreparation = (name: string): boolean =>
  name === "preparar_manutencao_cliente" || name === "preparar_revogacao_acesso";
export const ownerClientsOnly = (actions: readonly string[]): boolean =>
  actions.length > 0 &&
  actions.every(
    (a) =>
      a === "listar_meus_clientes" ||
      a === "consultar_meu_cliente" ||
      a === "preparar_manutencao_cliente",
  );
export const validOwnerClientActions = (actions: readonly string[]): boolean =>
  (!actions.includes("preparar_manutencao_cliente") || actions.includes("consultar_meu_cliente")) &&
  (!actions.includes("preparar_revogacao_acesso") || actions.includes("listar_clientes_do_agente"));

const page = {
  offset: z.int().min(0).max(100000).default(0),
  limit: z.int().min(1).max(100).default(25),
};
const client = z.strictObject({ clientId: z.uuid() });
const link = client.extend({ agentId: z.uuid() });
const management = client.extend({ action: z.enum(["approve", "reject", "active", "blocked"]) });
export const ownerClientChange = z.union([
  management,
  link.extend({ action: z.literal("revoke") }),
]);
export type OwnerClientChange = z.infer<typeof ownerClientChange>;

export function parseOwnerClientChange(tool: OwnerClientAction, args: unknown): OwnerClientChange {
  return tool === "preparar_manutencao_cliente"
    ? management.parse(args)
    : { ...link.parse(args), action: "revoke" };
}

const schemas = {
  listar_meus_clientes: z.strictObject(page),
  consultar_meu_cliente: client,
  listar_clientes_do_agente: z.strictObject({ agentId: z.uuid(), ...page }),
  preparar_manutencao_cliente: management,
  preparar_revogacao_acesso: link,
};

export type ClientQuery = { offset: number; limit: number } & (
  | { kind: "clients" }
  | { kind: "client"; clientId: string }
  | { kind: "links"; agentId: string }
  | { kind: "link"; agentId: string; clientId: string }
);
export function ownerClientQuery(tool: OwnerClientAction, args: unknown): ClientQuery {
  if (tool === "listar_meus_clientes")
    return { kind: "clients", ...schemas.listar_meus_clientes.parse(args ?? {}) };
  if (tool === "listar_clientes_do_agente")
    return { kind: "links", ...schemas.listar_clientes_do_agente.parse(args) };
  return { kind: "client", ...client.parse(args), offset: 0, limit: 1 };
}
const status = z.enum(["active", "pending", "blocked", "rejected"]);
const clientRow = client.extend({
  status,
  version: z.string().regex(/^[0-9]{1,19}\.[0-9]{1,16}$/),
});
const linkRow = link.extend({ status, version: z.iso.datetime() });
type ClientRow = z.infer<typeof clientRow> | z.infer<typeof linkRow>;
export function checkClientPage(query: ClientQuery, raw: unknown): ClientRow[] {
  const row = "agentId" in query ? linkRow : clientRow;
  const { items } = z
    .object({
      items: z.array(row).max(query.limit),
      offset: z.literal(query.offset),
      limit: z.literal(query.limit),
    })
    .refine(
      (value) =>
        (!("clientId" in query) ||
          (value.items.length === 1 && value.items[0]?.clientId === query.clientId)) &&
        (!("agentId" in query) ||
          value.items.every((item) => "agentId" in item && item.agentId === query.agentId)) &&
        new Set(value.items.map((item) => item.clientId)).size === value.items.length,
    )
    .parse(raw);
  return items;
}
export function clientPageResult(
  query: ClientQuery,
  items: ClientRow[],
): {
  items: { clientId: string; status: z.infer<typeof status>; agentId?: string }[];
  offset: number;
  limit: number;
  nextOffset: number | null;
} {
  const { offset, limit } = query;
  return {
    items: items.map((item) => ({
      clientId: item.clientId,
      status: item.status,
      ...("agentId" in query ? { agentId: query.agentId } : {}),
    })),
    offset,
    limit,
    nextOffset:
      !("clientId" in query) && items.length === limit && offset + limit <= 100000
        ? offset + limit
        : null,
  };
}
export function ownerClientDescriptors(
  actions: readonly string[],
): { name: string; description: string; inputSchema: Record<string, unknown> }[] {
  const descriptions = {
    listar_meus_clientes:
      "Lista clientes sob gestão do proprietário, inclusive cadastros pendentes.",
    consultar_meu_cliente: "Consulta a situação do cliente sob gestão do proprietário.",
    listar_clientes_do_agente:
      "Lista os vínculos aprovados do agente selecionado. O vínculo não concede gestão do cadastro.",
    preparar_manutencao_cliente:
      "Prepara aprovação, recusa, bloqueio ou reativação do cliente. Entregue o código ao proprietário para revisão no console. Não executa a mudança.",
    preparar_revogacao_acesso:
      "Prepara a revogação de um vínculo entre cliente e agente. Entregue o código ao proprietário para revisão no console. Não revoga o acesso.",
  };
  return ownerClientActions
    .filter((name) => actions.includes(name))
    .map((name) => ({
      name,
      description: descriptions[name],
      inputSchema: z.toJSONSchema(schemas[name], { io: "input", target: "draft-7" }),
    }));
}
