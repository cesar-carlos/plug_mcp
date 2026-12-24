import { z } from "zod";
import { sourceRestrictionsSchema } from "../../domain/persona-v2/source-restrictions.js";

export const sourceRegistrationSchema = z.strictObject({
  name: z.string().min(1).max(200),
  purpose: z.string().min(1).max(5000),
  environment: z.string().min(1).max(100),
  agentId: z.uuid(),
  database: z.string().min(1).max(500).optional(),
  rowRestrictions: sourceRestrictionsSchema.default([]),
  dialect: z.enum(["postgres", "mssql", "sybase"]),
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
  clientToken: z.string().min(1).max(8192),
});

export const sourceReplacementSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  source: sourceRegistrationSchema,
});

export const sourceVerifySchema = z.strictObject({
  attemptId: z.uuid(),
  accountRef: z.string().min(1).max(200),
  expectedClientId: z.string().min(1).max(200),
  agentId: z.uuid(),
  requestId: z.string().min(1).max(200).optional(),
  expectedRevision: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200),
  purpose: z.string().min(1).max(5000),
  environment: z.string().min(1).max(100),
  dialect: z.enum(["postgres", "mssql", "sybase"]),
  database: z.string().min(1).max(500).optional(),
  rowRestrictions: sourceRestrictionsSchema.default([]),
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
  clientToken: z.string().min(1).max(8192),
  sessionKind: z.enum(["responsible", "source_holder"]),
  continuationRef: z.string().min(1).max(200).optional(),
  accountLabel: z.string().min(1).max(200).optional(),
  agentName: z.string().min(1).max(200).optional(),
});

export const sourceConfirmationSchema = z.strictObject({
  attemptId: z.uuid(),
  previewRef: z.string().min(1).max(200),
  expectedRevision: z.string().min(1).max(100),
  confirmed: z.literal(true),
});

export type SourceVerifyInput = z.infer<typeof sourceVerifySchema>;
export type SourceConfirmationInput = z.infer<typeof sourceConfirmationSchema>;

export function isSourceConfirmationBody(body: unknown): boolean {
  return sourceConfirmationSchema.safeParse(body).success;
}
