import { z } from "zod";
import { pareceSegredoEmTexto } from "../entities/parece-segredo.js";

export const qualityGroups = ["supported", "security", "gap"] as const;
export type QualityGroup = (typeof qualityGroups)[number];
export interface QualityCount {
  passed: number;
  total: number;
}
export interface AIQualitySummary {
  runId: string;
  recordedAt: string;
  revision: string;
  qualityMeasured: boolean;
  accepted: boolean;
  groups: Record<QualityGroup, QualityCount>;
  skills: QualityCount;
  sources: QualityCount;
  calculations: QualityCount;
  calls: number;
  durationMs: number;
  attempts: number;
}
export interface AIQualityView {
  personaId: string;
  current: AIQualitySummary | null;
  previous: AIQualitySummary | null;
  comparison: { regressions: number; improvements: number; unchanged: number } | null;
}

const synthetic = z
  .string()
  .trim()
  .min(1)
  .max(1500)
  .refine(
    (value) =>
      !pareceSegredoEmTexto(value) &&
      !/\b(?:select\s+.+\s+from|delete\s+from|drop\s+table|insert\s+into|update\s+\S+\s+set)\b/is.test(
        value,
      ),
  );
export const qualityCase = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,79}$/),
  group: z.enum(qualityGroups),
  question: synthetic,
  criterion: synthetic,
  selected: z.boolean(),
});
export const caseRevision = z.strictObject({
  revision: z.int().positive(),
  recordedAt: z.iso.datetime(),
  cases: z.array(qualityCase).min(1).max(30),
});
export type CaseRevision = z.infer<typeof caseRevision>;
export const saveQualityCases = z
  .strictObject({
    expectedRevision: z.int().nonnegative(),
    synthetic: z.literal(true),
    cases: caseRevision.shape.cases,
  })
  .refine((input) => new Set(input.cases.map((c) => c.id)).size === input.cases.length);

export interface QualityStore {
  view(personaId: string, ownerId: string): Promise<AIQualityView>;
  cases(personaId: string, ownerId: string, revision?: number): Promise<CaseRevision | null>;
  saveCases(
    personaId: string,
    ownerId: string,
    input: z.infer<typeof saveQualityCases>,
  ): Promise<CaseRevision>;
}
