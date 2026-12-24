import { z } from "zod";

const uuid = z.uuid();
const opaqueRef = z.string().min(16).max(128);

export const GESTAO_PERSONA_TOOL_NAMES = [
  "listar_contas_autorizadas",
  "listar_agentes_da_conta",
  "consultar_pedidos_de_acesso",
  "solicitar_acesso_agente",
  "reenviar_pedido_de_acesso",
] as const;

export const ACTION_REQUEST_TOOLS = [
  "listar_acoes_autorizadas",
  "solicitar_revisao_acao",
  "consultar_solicitacao_acao",
] as const;
export type GestaoPersonaToolName =
  (typeof GESTAO_PERSONA_TOOL_NAMES)[number] | (typeof ACTION_REQUEST_TOOLS)[number];
export const actionCatalogSchema = z.strictObject({
  accountRef: uuid,
  agentId: z.uuid().toLowerCase(),
});
export const actionRequestSchema = actionCatalogSchema.extend({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  attemptId: z.uuid().toLowerCase(),
});

export const listarContasAutorizadasSchema = z.strictObject({});

export const listarAgentesDaContaSchema = z.strictObject({
  accountRef: opaqueRef,
  clientId: uuid.optional(),
  offset: z.number().int().nonnegative().max(10_000).optional(),
  limit: z.number().int().positive().max(100).optional(),
});

export const consultarPedidosDeAcessoSchema = z.strictObject({
  accountRef: opaqueRef,
  clientId: uuid.optional(),
  agentId: uuid.optional(),
  offset: z.number().int().nonnegative().max(10_000).optional(),
  limit: z.number().int().positive().max(100).optional(),
});

export const solicitarAcessoAgenteSchema = z.strictObject({
  accountRef: opaqueRef,
  clientId: uuid.optional(),
  agentId: uuid,
});

export const reenviarPedidoDeAcessoSchema = z.strictObject({
  accountRef: opaqueRef,
  clientId: uuid.optional(),
  agentId: uuid,
  requestId: uuid.optional(),
});

export const consultarComTentativaSchema = consultarPedidosDeAcessoSchema.extend({
  agentId: z.uuid().toLowerCase().optional(),
  attemptId: uuid.optional(),
});
export const solicitarComTentativaSchema = solicitarAcessoAgenteSchema.extend({
  agentId: z.uuid().toLowerCase(),
  attemptId: uuid,
});
export const reenviarComTentativaSchema = reenviarPedidoDeAcessoSchema.extend({
  agentId: z.uuid().toLowerCase(),
  attemptId: uuid,
  requestId: uuid,
  expectedRevision: z.int().positive(),
});

export const iniciarCadastroFonteSchema = z
  .strictObject({
    requestId: uuid.optional(),
    accountRef: opaqueRef.optional(),
    agentId: uuid.optional(),
  })
  .superRefine((value, ctx) => {
    const present = [value.requestId, value.accountRef, value.agentId].filter(
      (item) => item !== undefined,
    ).length;
    if (present > 0 && present < 3) {
      ctx.addIssue({
        code: "custom",
        message: "Pedido aprovado exige requestId, accountRef e agentId juntos.",
      });
    }
  });

export const consultarResultadoCadastroFonteSchema = z.strictObject({
  resultRef: uuid,
});

export type IniciarCadastroFonteInput = z.infer<typeof iniciarCadastroFonteSchema>;

export const hasApprovedAccessBinding = (input: IniciarCadastroFonteInput): boolean =>
  input.requestId !== undefined || input.accountRef !== undefined || input.agentId !== undefined;
