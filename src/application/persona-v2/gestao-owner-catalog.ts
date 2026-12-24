import { z } from "zod";

/**
 * First-delivery owner catalog. F01–F03 add clients, bindings and hub catalog later.
 * Names match M06's minimum list so P00 can wire one descriptor set.
 */
export const GESTAO_OWNER_TOOL_NAMES = [
  "listar_meus_agentes",
  "listar_solicitacoes_recebidas",
  "preparar_decisao_de_acesso",
] as const;

export type GestaoOwnerToolName = (typeof GESTAO_OWNER_TOOL_NAMES)[number];

export const GESTAO_OWNER_HIDDEN_TOOLS = [
  "aprovar_acesso",
  "recusar_acesso",
  "decidir",
  "consultar_dados",
  "consultar_fonte",
  "listar_fontes",
  "validar_consulta",
  "iniciar_cadastro_fonte",
  "solicitar_acesso_agente",
  "listar_contas_autorizadas",
] as const;

export const isGestaoOwnerToolName = (name: string): name is GestaoOwnerToolName =>
  (GESTAO_OWNER_TOOL_NAMES as readonly string[]).includes(name);

const emptyObjectSchema = {
  type: "object",
  properties: {} as Record<string, never>,
  additionalProperties: false,
} as const;

export const gestaoOwnerListInboxInputSchema = z.strictObject({
  status: z.string().min(1).max(40).optional(),
  agentId: z.uuid().optional(),
  cursor: z.string().min(1).max(200).optional(),
  pageSize: z.number().int().min(1).max(30).optional(),
});

export const gestaoOwnerPrepareInputSchema = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.number().int().positive(),
  publicRoundRef: z.uuid().optional(),
});

export const gestaoOwnerListAgentsInputSchema = z.strictObject({
  cursor: z.string().min(1).max(200).optional(),
  pageSize: z.number().int().min(1).max(30).optional(),
});

export const gestaoOwnerToolDescriptors = (): readonly {
  name: GestaoOwnerToolName;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: readonly string[];
    additionalProperties: false;
  };
}[] => [
  {
    name: "listar_meus_agentes",
    description:
      "Projeção mínima dos agentes do titular a partir das concessões selecionadas e da caixa. Não é o catálogo do hub (F03). Sem skills, fontes ou SQL.",
    inputSchema: {
      type: "object",
      properties: {
        cursor: { type: "string" },
        pageSize: { type: "integer", minimum: 1, maximum: 30 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "listar_solicitacoes_recebidas",
    description:
      "Lista pedidos recebidos do proprietário autenticado. Filtra pela concessão vigente antes de paginar. Não aprova nem executa SQL.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        agentId: { type: "string", format: "uuid" },
        cursor: { type: "string" },
        pageSize: { type: "integer", minimum: 1, maximum: 30 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "preparar_decisao_de_acesso",
    description:
      "Prepara a revisão humana de um pedido e devolve só o link. Não aprova, recusa nem altera a rodada. A confirmação é POST no navegador pelo proprietário.",
    inputSchema: {
      type: "object",
      properties: {
        requestId: { type: "string", format: "uuid" },
        expectedRevision: { type: "integer", minimum: 1 },
        publicRoundRef: { type: "string", format: "uuid" },
      },
      required: ["requestId", "expectedRevision"],
      additionalProperties: false,
    },
  },
];

export const gestaoOwnerEmptyDescriptor = emptyObjectSchema;
