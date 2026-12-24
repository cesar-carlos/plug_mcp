import { createHash } from "node:crypto";
import { z } from "zod";
import { gestaoConsentSelectionV1Schema } from "./gestao-persistence.js";

export const gestaoOauthBindingSchema = z.strictObject({
  clientId: z.url(),
  redirectUri: z.url(),
  resource: z.url(),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export const gestaoOauthIdentitySchema = z.strictObject({
  userId: z.uuid(),
  tokenId: z.uuid(),
  tokenVersion: z.number().int().positive(),
  grantId: z.uuid().optional(),
});

/** JSON cifrado. `consumed_at` fica só na coluna relacional. */
export const gestaoOauthConteudoSchema = z.strictObject({
  binding: gestaoOauthBindingSchema,
  identity: gestaoOauthIdentitySchema.optional(),
  selection: gestaoConsentSelectionV1Schema.optional(),
  state: z.string().max(4096).optional(),
  nonceHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  csrfHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

export type GestaoOauthConteudo = z.infer<typeof gestaoOauthConteudoSchema>;
export type GestaoOauthIdentity = z.infer<typeof gestaoOauthIdentitySchema>;

const uuidFromSeed = (seed: string): string => {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, 16);
  const copy = Buffer.from(bytes);
  copy[6] = (copy[6]! & 0x0f) | 0x50;
  copy[8] = (copy[8]! & 0x3f) | 0x80;
  const hex = copy.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

export const gestaoCeilingGrantId = (tokenId: string, version: number): string =>
  uuidFromSeed(`gestao-ceiling:${tokenId}:${String(version)}`);

export const gestaoOauthAuthHashSeed = (transactionId: string): string =>
  `gestao-oauth-auth:${transactionId}`;
