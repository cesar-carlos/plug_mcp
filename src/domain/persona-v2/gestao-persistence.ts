import { z } from "zod";

export const GESTAO_PREVIEW_TTL_MS = 15 * 60 * 1000;

/** Encoded in grant/consent action lists so M01 payloads stay closed. */
export const GESTAO_NEW_AGENT_IDS_ACTION = "solicitar_ids_novos";

export const GESTAO_ACTIONS = ["consultar", "solicitar", "reenviar", "preparar_acao"] as const;
export type GestaoAction = (typeof GESTAO_ACTIONS)[number];
export const gestaoActionSchema = z.enum(GESTAO_ACTIONS);

export type GestaoNewAgentIds = "none" | "allowed";
export const gestaoNewAgentIdsSchema = z.enum(["none", "allowed"]);

export type GestaoProfile = "persona" | "gestao";
export type GestaoOriginatorKind = "persona_token" | "gestao_token";
export type GestaoFonteAttemptState =
  "preview" | "committed" | "uncertain" | "cancelled" | "expired";
export type GestaoAccountLinkStatus = "active" | "unlinked" | "revoked";

export const gestaoFontePreviewContextSchema = z.strictObject({
  personaId: z.uuid(),
  ownerId: z.uuid(),
  attemptId: z.uuid(),
  revision: z.number().int().positive(),
  hubOrigin: z.string().min(1).max(500),
  sourceClientId: z.string().min(1).max(200),
  agentId: z.uuid().optional(),
  identityHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  database: z.string().min(1).max(200).optional(),
  dialect: z.enum(["postgres", "mssql", "sybase"]).optional(),
  purpose: z.string().min(1).max(200).optional(),
  environment: z.string().min(1).max(100).optional(),
  expiresAt: z.iso.datetime(),
});
export type GestaoFontePreviewContext = z.infer<typeof gestaoFontePreviewContextSchema>;

export const gestaoTokenGrantPayloadSchema = z.strictObject({
  actionKeys: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(1)
    .max(100)
    .readonly()
    .optional(),
  clientRead: z
    .strictObject({
      hubOrigin: z.url(),
      mcpOrigin: z.url(),
      hubClientId: z.uuid(),
      grantId: z.uuid(),
      accountRef: z.string().min(1).max(150),
      accountLinkVersion: z.int().positive(),
      proof: z.string().regex(/^mgv1_[A-Za-z0-9_-]{43}$/),
    })
    .optional(),
  // Exclusivo da conexão manual de leitura do proprietário, dentro de grant_enc.
  ownerRead: z
    .strictObject({
      hubOrigin: z.url(),
      mcpOrigin: z.url(),
      hubUserId: z.uuid(),
      grantId: z.uuid(),
      proof: z.string().regex(/^mgv1_[A-Za-z0-9_-]{43}$/),
    })
    .optional(),
  profile: z.enum(["persona", "gestao"]),
  originatorKind: z.enum(["persona_token", "gestao_token"]),
  originatorId: z.uuid(),
  originatorVersion: z.number().int().positive(),
  accountLinkId: z.uuid().optional(),
  actions: z.array(z.string().min(1).max(100)).max(100).readonly(),
  agentIds: z.array(z.uuid()).max(1000).readonly(),
  expiresAt: z.iso.datetime().optional(),
});
export type GestaoTokenGrantPayload = z.infer<typeof gestaoTokenGrantPayloadSchema>;

/** Flattened M01 envelope. Multiple accounts share the same actions/agents until mapped per vínculo. */
export const gestaoConsentSelectionV1Schema = z.strictObject({
  accountLinkIds: z.array(z.uuid()).max(1000).readonly(),
  actions: z.array(z.string().min(1).max(100)).max(100).readonly(),
  agentIds: z.array(z.uuid()).max(1000).readonly(),
});
export type GestaoConsentSelectionV1 = z.infer<typeof gestaoConsentSelectionV1Schema>;

export const gestaoConsentEntrySchema = z.strictObject({
  // Legacy isolated entries have no grantId and cannot authorize live OAuth management.
  grantId: z.uuid().optional(),
  accountLinkId: z.uuid(),
  accountLinkVersion: z.number().int().positive(),
  actions: z.array(gestaoActionSchema).max(4).readonly(),
  agentIds: z.array(z.uuid()).max(1000).readonly(),
  newAgentIds: gestaoNewAgentIdsSchema,
  expiresAt: z.iso.datetime().optional(),
});
export type GestaoConsentEntry = z.infer<typeof gestaoConsentEntrySchema>;

export const gestaoConsentSelectionV2Schema = z.strictObject({
  entries: z.array(gestaoConsentEntrySchema).max(1000).readonly(),
});

export type GestaoConsentSelection = z.infer<typeof gestaoConsentSelectionV2Schema>;

const unique = <T>(values: readonly T[]): readonly T[] => [...new Set(values)];

const knownActions = (raw: readonly string[]): readonly GestaoAction[] =>
  unique(raw.filter((item): item is GestaoAction => gestaoActionSchema.safeParse(item).success));

const newAgentIdsFrom = (raw: readonly string[]): GestaoNewAgentIds =>
  raw.includes(GESTAO_NEW_AGENT_IDS_ACTION) ? "allowed" : "none";

export const encodeGestaoActions = (
  actions: readonly GestaoAction[],
  newAgentIds: GestaoNewAgentIds,
): readonly string[] =>
  unique([...actions, ...(newAgentIds === "allowed" ? [GESTAO_NEW_AGENT_IDS_ACTION] : [])]);

export const decodeGestaoActions = (
  raw: readonly string[],
): { actions: readonly GestaoAction[]; newAgentIds: GestaoNewAgentIds } => ({
  actions: knownActions(raw),
  newAgentIds: newAgentIdsFrom(raw),
});

const v1ToEntries = (value: GestaoConsentSelectionV1): GestaoConsentSelection => {
  const decoded = decodeGestaoActions(value.actions);
  return {
    entries: unique(value.accountLinkIds).map((accountLinkId) => ({
      accountLinkId,
      accountLinkVersion: 1,
      actions: decoded.actions,
      agentIds: unique(value.agentIds),
      newAgentIds: decoded.newAgentIds,
    })),
  };
};

/** Dual reader: v2 entries, then flattened v1. Omitted/empty collections grant nothing. */
export const parseGestaoConsentSelection = (value: unknown): GestaoConsentSelection => {
  if (value === undefined || value === null) {
    return { entries: [] };
  }
  const v2 = gestaoConsentSelectionV2Schema.safeParse(value);
  if (v2.success) {
    return v2.data;
  }
  return v1ToEntries(gestaoConsentSelectionV1Schema.parse(value));
};

export const gestaoConsentSelectionSchema = z.preprocess(
  (value) => parseGestaoConsentSelection(value),
  gestaoConsentSelectionV2Schema,
);

export interface GestaoFonteClient {
  readonly fonteId: string;
  readonly personaId: string;
  readonly hubOrigin: string;
  readonly hubClientId: string;
  readonly identityRevision: number;
  readonly verifiedAt: Date;
}

export interface GestaoFontePreview {
  readonly id: string;
  readonly personaId: string;
  readonly ownerId: string;
  readonly attemptId: string;
  readonly hubOrigin: string;
  readonly sourceClientId: string;
  readonly revision: number;
  readonly context: GestaoFontePreviewContext;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
  readonly cancelledAt: Date | null;
}

export interface GestaoFonteAttempt {
  readonly attemptId: string;
  readonly personaId: string;
  readonly ownerId: string;
  readonly fonteId: string | null;
  readonly contentHash: string;
  readonly state: GestaoFonteAttemptState;
  readonly resultado: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface GestaoAccountLink {
  readonly id: string;
  readonly personaId: string;
  readonly hubOrigin: string;
  readonly hubClientId: string;
  readonly version: number;
  readonly status: GestaoAccountLinkStatus;
  readonly linkedAt: Date;
  readonly unlinkedAt: Date | null;
}

export interface GestaoTokenGrant {
  readonly id: string;
  readonly profile: GestaoProfile;
  readonly originatorKind: GestaoOriginatorKind;
  readonly originatorId: string;
  readonly originatorVersion: number;
  readonly personaId: string | null;
  readonly userId: string | null;
  readonly accountLinkId: string | null;
  readonly payload: GestaoTokenGrantPayload;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface GestaoConsent {
  readonly id: string;
  readonly profile: GestaoProfile;
  readonly originatorKind: GestaoOriginatorKind;
  readonly originatorId: string;
  readonly originatorVersion: number;
  readonly selection: GestaoConsentSelection;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface GestaoUserIdentity {
  readonly id: string;
  readonly hubOrigin: string;
  readonly hubUserId: string;
}

export interface GestaoUserToken {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly tokenHash: string;
  readonly authorizationVersion: number;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface GestaoUserAudit {
  readonly id: string;
  readonly userId: string;
  readonly evento: string;
  readonly origem: string;
  readonly sucesso: boolean;
  readonly createdAt: Date;
}

export interface GestaoUserOauthRecord {
  readonly idHash: string;
  readonly userId: string | null;
  readonly grantId: string | null;
  readonly tipo: "transaction" | "code" | "access_token" | "refresh_token";
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
  readonly conteudo: string;
}
