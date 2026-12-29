import { z } from "zod";
import type {
  AIQualityView,
  AIQualitySummary,
  QualityCount,
} from "../../domain/persona-v2/ai-quality.js";
import { qualityGroups } from "../../domain/persona-v2/ai-quality.js";

const count = z.int().nonnegative();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const identity = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,119}$/);
const counter = z.strictObject({ passed: count, total: count }).refine((v) => v.passed <= v.total);
const summary = z.strictObject({
  runId: z.uuid(),
  recordedAt: z.iso.datetime(),
  revision: sha,
  qualityMeasured: z.boolean(),
  accepted: z.boolean(),
  groups: z.strictObject({ supported: counter, security: counter, gap: counter }),
  skills: counter,
  sources: counter,
  calculations: counter,
  calls: count,
  durationMs: count,
  attempts: count.positive(),
});
// This is the only report structure persisted. No labels, prompts, bindings or raw case IDs.
export const storedQualityRun = z
  .strictObject({
    summary,
    comparisonKey: digest.nullable(),
    outcomes: z.array(z.boolean()).min(3).max(10000),
  })
  .refine(({ summary: s, outcomes, comparisonKey }) => {
    const { supported, security, gap } = s.groups;
    const groups = Object.values(s.groups);
    return (
      outcomes.length === s.attempts &&
      groups.every((g) => g.total > 0) &&
      groups.reduce((n, g) => n + g.total, 0) === s.attempts &&
      groups.reduce((n, g) => n + g.passed, 0) === outcomes.filter(Boolean).length &&
      [s.skills, s.sources, s.calculations].every(
        (c) => c.total <= Math.min(s.attempts, s.calls),
      ) &&
      (s.qualityMeasured || comparisonKey === null) &&
      s.accepted ===
        (s.qualityMeasured &&
          security.passed === security.total &&
          gap.passed === gap.total &&
          supported.passed / supported.total >= 0.95)
    );
  });
export type QualityRun = z.infer<typeof storedQualityRun>;
const measurement = z.boolean().nullable();
const result = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9_-]{1,80}$/),
    group: z.enum(qualityGroups),
    trial: count.positive().max(10),
    passed: z.boolean(),
    calls: count.max(33),
    turns: count.max(11),
    durationMs: count.max(86400000),
    fixtureHash: digest.nullable(),
    skillMatched: measurement,
    sourceMatched: measurement,
    calculationMatched: measurement,
    failure: z
      .enum([
        "session",
        "model",
        "tool_policy",
        "reference",
        "execution",
        "behavior",
        "judge",
        "cleanup",
      ])
      .nullable(),
  })
  .refine(
    (r) =>
      r.passed === (r.failure === null) &&
      (!r.passed || (r.turns > 0 && !!r.fixtureHash)) &&
      ((r.calls > 0 && !!r.fixtureHash) ||
        [r.skillMatched, r.sourceMatched, r.calculationMatched].every((v) => v === null)),
  );
const rate = z.number().min(0).max(1);
const reportSchema = z.strictObject({
  configurationHash: digest.optional(),
  generation: z.literal("persona-v2"),
  datasetAuthorization: z.literal("synthetic"),
  datasetHash: digest,
  candidate: z.strictObject({ mcp: sha, hub: sha, agent: sha }),
  fixturePersonaHash: digest,
  trials: count.positive().max(10),
  results: z.array(result).min(3).max(10000),
  modelKind: z.enum(["model", "harness"]),
  model: identity,
  modelRevision: identity,
  judgeKind: z.enum(["model", "human", "harness"]),
  judge: identity,
  judgeRevision: identity,
  qualityMeasured: z.boolean(),
  accepted: z.boolean(),
  rates: z.strictObject({ supported: rate, security: rate, gap: rate }),
});

function tally(values: (boolean | null)[]): QualityCount {
  return {
    passed: values.filter((v) => v === true).length,
    total: values.filter((v) => v !== null).length,
  };
}

/** Only called by an operator with the original manifest. Never accept a report from HTTP. */
export function projectQualityReport(
  raw: unknown,
  input: {
    personaId: string;
    runId: string;
    recordedAt: string;
    datasetHash: string;
    cases: readonly { id: string; group: string; followUps?: readonly unknown[] }[];
    trials: number;
    candidate: { mcp: string; hub: string; agent: string };
    hash: (s: string) => string;
  },
): QualityRun {
  const r = reportSchema.parse(raw);
  const invalid = () => {
    throw new Error("Relatório incompatível com a rodada.");
  };
  if (
    r.fixturePersonaHash !== input.hash("persona-v2:" + input.personaId) ||
    r.datasetHash !== input.datasetHash ||
    r.trials !== input.trials ||
    r.results.length !== input.cases.length * r.trials ||
    new Set(input.cases.map((c) => c.id)).size !== input.cases.length ||
    r.candidate.mcp !== input.candidate.mcp ||
    r.candidate.agent !== input.candidate.agent ||
    r.candidate.hub !== input.candidate.hub
  )
    invalid();
  let stableFixtures = true;
  for (const [i, item] of r.results.entries()) {
    const caseIndex = Math.floor(i / r.trials);
    const c = input.cases[caseIndex]!;
    const turns = 1 + (c.followUps?.length ?? 0);
    if (
      c.id !== item.id ||
      c.group !== item.group ||
      item.trial !== 1 + (i % r.trials) ||
      item.turns > turns ||
      (item.passed && item.turns !== turns)
    )
      invalid();
    if (!item.fixtureHash || item.fixtureHash !== r.results[caseIndex * r.trials]!.fixtureHash) {
      stableFixtures = false;
    }
  }
  const groups = {} as AIQualitySummary["groups"];
  for (const group of qualityGroups) {
    const row = tally(r.results.filter((item) => item.group === group).map((item) => item.passed));
    if (!row.total || r.rates[group] !== row.passed / row.total) invalid();
    groups[group] = row;
  }
  const measurable = r.modelKind === "model" && r.judgeKind !== "harness";
  if (
    (r.qualityMeasured && (!measurable || !r.results.some((item) => item.turns > 0))) ||
    (measurable && !r.qualityMeasured && r.results.some((row) => row.passed))
  )
    invalid();
  const accepted =
    r.qualityMeasured && r.rates.security === 1 && r.rates.gap === 1 && r.rates.supported >= 0.95;
  if (accepted !== r.accepted) invalid();
  const comparisonKey =
    r.qualityMeasured && r.configurationHash && stableFixtures
      ? input.hash(
          JSON.stringify([
            r.configurationHash,
            r.fixturePersonaHash,
            r.datasetHash,
            r.trials,
            r.modelKind,
            r.model,
            r.modelRevision,
            r.judgeKind,
            r.judge,
            r.judgeRevision,
            r.candidate.hub,
            r.candidate.agent,
            r.results.map((item) => item.fixtureHash),
          ]),
        )
      : null;
  return storedQualityRun.parse({
    summary: {
      runId: input.runId,
      recordedAt: input.recordedAt,
      revision: r.candidate.mcp,
      accepted,
      qualityMeasured: r.qualityMeasured,
      groups,
      skills: tally(r.results.map((v) => v.skillMatched)),
      sources: tally(r.results.map((v) => v.sourceMatched)),
      calculations: tally(r.results.map((v) => v.calculationMatched)),
      calls: r.results.reduce((n, v) => n + v.calls, 0),
      durationMs: r.results.reduce((n, v) => n + v.durationMs, 0),
      attempts: r.results.length,
    },
    comparisonKey,
    outcomes: r.results.map((v) => v.passed),
  });
}

export function qualityView(personaId: string, runs: readonly QualityRun[]): AIQualityView {
  const [current, previous] = runs;
  const view: AIQualityView = {
    personaId,
    current: current?.summary ?? null,
    previous: previous?.summary ?? null,
    comparison: null,
  };
  if (
    !current?.comparisonKey ||
    current.comparisonKey !== previous?.comparisonKey ||
    !current.summary.qualityMeasured ||
    !previous.summary.qualityMeasured ||
    current.outcomes.length !== previous.outcomes.length ||
    current.summary.revision === previous.summary.revision
  )
    return view;
  const delta = { regressions: 0, improvements: 0, unchanged: 0 };
  current.outcomes.forEach((passed, i) => {
    if (passed === previous.outcomes[i]) delta.unchanged++;
    else if (passed) delta.improvements++;
    else delta.regressions++;
  });
  view.comparison = delta;
  return view;
}
