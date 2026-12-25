import { z } from "zod";
import { GESTAO_ERROR_CODES } from "../../../domain/persona-v2/gestao/erros.js";
import { GESTAO_PERFIS } from "../../../domain/persona-v2/gestao/identidade.js";

const isoDate = z.iso.datetime({ offset: true });
const uuid = z.uuid();
const opaqueRef = z.string().min(16).max(128);
const displayName = z.string().min(1).max(200);

export const gestaoErroSchema = z.strictObject({
  code: z.enum(GESTAO_ERROR_CODES),
  httpStatus: z.union([
    z.literal(400),
    z.literal(401),
    z.literal(403),
    z.literal(404),
    z.literal(409),
    z.literal(413),
    z.literal(429),
    z.literal(503),
  ]),
  supportId: uuid,
  retry: z.literal(false),
});

export const gestaoContaResumoSchema = z.strictObject({
  accountRef: opaqueRef,
  clientId: uuid,
  displayName,
  own: z.boolean(),
  status: z.enum(["active", "pending", "blocked", "unknown"]),
});

export const gestaoSessaoSchema = z.strictObject({
  sessionId: opaqueRef,
  kind: z.enum(["cliente_responsavel", "cliente_adicional", "gestao_user"]),
  perfil: z.enum(GESTAO_PERFIS),
  hubOrigin: z.url(),
  subjectId: uuid,
  papel: z.enum(["client", "user", "admin", "none"]),
  estado: z.enum([
    "ativa",
    "expirada",
    "revogada",
    "papel_perdido",
    "refresh_consumido",
    "saida_local_revogacao_remota_incerta",
  ]),
  expiresAt: isoDate,
  tokenVersion: z.number().int().nonnegative(),
  personaId: uuid.nullable(),
  additionalAccount: gestaoContaResumoSchema.nullable(),
});

export const gestaoSessaoExemploSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  session: gestaoSessaoSchema,
  error: gestaoErroSchema.nullable(),
});

const pedidoEstado = z.enum([
  "absent",
  "pending",
  "approved",
  "rejected",
  "expired",
  "revoked",
  "unknown",
]);
const pedidoAcao = z.enum([
  "solicitar",
  "acompanhar",
  "reenviar",
  "reabrir",
  "decidir",
  "conferir",
  "nenhuma",
]);

export const gestaoPedidoSchema = z.strictObject({
  requestId: uuid,
  roundId: uuid,
  revision: z.number().int().positive(),
  clientId: uuid,
  agentId: uuid,
  estado: pedidoEstado,
  eligibleActions: z.array(pedidoAcao).max(8).readonly(),
  retryAfter: isoDate.nullable(),
});

export const gestaoComprovanteSchema = z.strictObject({
  attemptId: uuid,
  requestId: uuid.nullable(),
  revision: z.number().int().positive().nullable(),
  estado: z.enum([
    "absent",
    "pending",
    "approved",
    "rejected",
    "expired",
    "revoked",
    "unknown",
    "conflict",
    "forbidden",
    "lost_response",
  ]),
  nextAction: pedidoAcao,
  supportId: uuid,
});

export const gestaoAcessoExemploSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  pedido: gestaoPedidoSchema.nullable(),
  comprovante: gestaoComprovanteSchema,
  error: gestaoErroSchema.nullable(),
});

export const gestaoPreviaFonteSchema = z.strictObject({
  attemptId: uuid,
  personaId: uuid,
  expectedClientId: uuid,
  observedClientId: uuid.nullable(),
  agentId: uuid,
  database: z.string().min(1).max(500),
  dialect: z.enum(["postgres", "mssql", "sybase"]),
  identityHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  revision: z.number().int().positive(),
  estado: z.enum([
    "valid",
    "account_mismatch",
    "identity_mismatch",
    "duplicate",
    "committed_unconfirmed",
    "expired",
    "cancelled",
  ]),
  existingSourceId: uuid.nullable(),
});

export const gestaoResultadoFonteSchema = z.strictObject({
  attemptId: uuid,
  sourceId: uuid.nullable(),
  committed: z.boolean(),
  responseLost: z.boolean(),
  nextAction: z.enum(["abrir", "conferir", "nova_previa", "entrar_com_conta", "nenhuma"]),
});

export const gestaoFonteExemploSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  previa: gestaoPreviaFonteSchema,
  resultado: gestaoResultadoFonteSchema,
  error: gestaoErroSchema.nullable(),
});

const acaoConcedida = z.enum([
  "consultar",
  "primeiro_pedido_selecionados",
  "primeiro_pedido_novo_id",
  "reenviar",
  "reabrir",
  "preparar_decisao",
  "consultar_clientes",
  "consultar_vinculos",
]);

export const gestaoVinculoGrantSchema = z.strictObject({
  grantId: uuid,
  accountRef: opaqueRef,
  clientId: uuid.nullable(),
  revision: z.number().int().positive(),
  agentIds: z.array(uuid).max(100).readonly(),
  actions: z.array(acaoConcedida).max(8).readonly(),
  newIds: z.boolean(),
  expiresAt: isoDate.nullable(),
});

export const gestaoConsentimentoSchema = z.strictObject({
  connectionId: uuid,
  perfil: z.enum(["cliente", "gestao"]),
  personaId: uuid.nullable(),
  selectedGrantIds: z.array(uuid).max(100).readonly(),
  grants: z.array(gestaoVinculoGrantSchema).max(100).readonly(),
});

export const gestaoConcessaoExemploSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  consentimento: gestaoConsentimentoSchema,
  error: gestaoErroSchema.nullable(),
});

export const gestaoCamposPermitidosSchema = z.strictObject({
  perfil: z.enum(GESTAO_PERFIS),
  fields: z.array(z.string().min(1).max(100)).max(64).readonly(),
});

export const gestaoCapacidadeExemploSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  perfil: z.enum(GESTAO_PERFIS),
  fields: z.array(z.string().min(1).max(100)).max(64).readonly(),
  error: gestaoErroSchema.nullable(),
});

export const gestaoExampleSchemas = {
  sessao: gestaoSessaoExemploSchema,
  acesso: gestaoAcessoExemploSchema,
  fonte: gestaoFonteExemploSchema,
  concessao: gestaoConcessaoExemploSchema,
  capacidade: gestaoCapacidadeExemploSchema,
} as const;

export type GestaoExampleKind = keyof typeof gestaoExampleSchemas;
