import { createHash, randomUUID } from "node:crypto";
import { open, writeFile } from "node:fs/promises";
import { z } from "zod";
import {
  projectQualityReport,
  qualityView,
} from "../../src/application/persona-v2/quality-report.js";
import type { QualityCount } from "../../src/domain/persona-v2/ai-quality.js";
import { personaEvaluationManifestSchema } from "../../tests/evaluation/persona-v2-contract.js";
import type { evaluatePersonaConsumer } from "../../tests/evaluation/persona-v2-evaluator.js";

type Report = Awaited<ReturnType<typeof evaluatePersonaConsumer>>;
type Attempt = Report["results"][number];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const configuration = z.object({ configurationHash: z.string().regex(/^[a-f0-9]{64}$/) });
interface Round {
  manifest: unknown;
  report: unknown;
}

function project(input: Round, personaId: string) {
  const manifest = personaEvaluationManifestSchema.parse(input.manifest);
  configuration.parse(input.report);
  if (manifest.datasetAuthorization !== "synthetic") throw new Error("Synthetic cases required");
  const trials = manifest.trials ?? 1;
  // Ephemeral metadata for the projection only. Never persist these as recorded runs.
  const run = projectQualityReport(input.report, {
    runId: randomUUID(),
    recordedAt: new Date().toISOString(),
    personaId,
    hash,
    candidate: manifest.candidate,
    trials,
    cases: manifest.cases,
    datasetHash: hash(JSON.stringify(manifest.cases)),
  });
  if (!run.comparisonKey || !run.summary.qualityMeasured) throw new Error("Missing measurement");
  // The strict projection validates the complete report, its order and all denominators.
  const rows = (input.report as Report).results;
  for (const [index, row] of rows.entries()) {
    const caseIndex = Math.floor(index / trials);
    const scenario = manifest.cases[caseIndex]!;
    if (row.fixtureHash !== rows[caseIndex * trials]!.fixtureHash)
      throw new Error("Different fixtures within one case");
    const factual = [scenario, ...(scenario.followUps ?? [])].filter(
      ({ expected }) => expected.decision === "responder" || expected.decision === "parcial",
    );
    if (
      (!factual.length &&
        [row.sourceMatched, row.skillMatched, row.calculationMatched].some(
          (metric) => metric !== null,
        )) ||
      (row.passed &&
        factual.length &&
        (row.calls < factual.length ||
          row.calculationMatched !== true ||
          (factual.every((t) => t.expected.sources.length) && row.sourceMatched !== true) ||
          (factual.every((t) => t.expected.behavior?.requireReadBindings) &&
            row.skillMatched !== true)))
    )
      throw new Error("Inconsistent factual evidence");
  }
  return { run, rows, trials };
}

function difference(base: number, current: number) {
  return { base, current, delta: current - base };
}
function measurement(base: boolean | null, current: boolean | null) {
  return {
    base,
    current,
    delta: base === null || current === null ? null : Number(current) - Number(base),
  };
}
function ratio(base: QualityCount, current: QualityCount) {
  return {
    base,
    current,
    deltaPassed: current.passed - base.passed,
    deltaTotal: current.total - base.total,
    deltaRate:
      base.total && current.total
        ? current.passed / current.total - base.passed / base.total
        : null,
  };
}
function change(base: Attempt, current: Attempt, caseIndex: number) {
  const matched = {
    passed: measurement(base.passed, current.passed),
    skill: measurement(base.skillMatched, current.skillMatched),
    source: measurement(base.sourceMatched, current.sourceMatched),
    calculation: measurement(base.calculationMatched, current.calculationMatched),
  };
  return {
    caseIndex,
    caseHash: hash("persona-v2:case:" + current.id),
    trial: current.trial,
    group: current.group,
    ...matched,
    regression: Object.values(matched).some((metric) => metric.delta === -1),
    calls: difference(base.calls, current.calls),
    durationMs: difference(base.durationMs, current.durationMs),
    failure: {
      base: base.failure,
      current: current.failure,
      changed: base.failure !== current.failure,
    },
  };
}
function failures(rows: Attempt[]) {
  const counts = new Map<NonNullable<Attempt["failure"]>, number>();
  for (const { failure } of rows) if (failure) counts.set(failure, (counts.get(failure) ?? 0) + 1);
  return counts;
}

function compare(persona: unknown, baseline: Round, candidate: Round) {
  const personaId = z.uuid().parse(persona);
  const before = project(baseline, personaId);
  const after = project(candidate, personaId);
  const { comparison } = qualityView(personaId, [after.run, before.run]);
  if (!comparison) throw new Error("Incompatible runs");
  const results = after.rows.map((item, i) =>
    change(before.rows[i]!, item, 1 + Math.floor(i / after.trials)),
  );
  const base = before.run.summary,
    current = after.run.summary;
  const baseFailures = failures(before.rows),
    currentFailures = failures(after.rows);
  const reasons = [...new Set([...baseFailures.keys(), ...currentFailures.keys()])].sort();
  return {
    generation: "persona-v2" as const,
    revisions: { base: base.revision, current: current.revision },
    aiAccepted: { base: base.accepted, current: current.accepted },
    lexicalAssessment: "not_measured" as const,
    attempts: results.length,
    outcomes: comparison,
    passed: ratio(
      { passed: before.run.outcomes.filter(Boolean).length, total: base.attempts },
      { passed: after.run.outcomes.filter(Boolean).length, total: current.attempts },
    ),
    regressedAttempts: results.filter((row) => row.regression).length,
    groups: {
      supported: ratio(base.groups.supported, current.groups.supported),
      security: ratio(base.groups.security, current.groups.security),
      gap: ratio(base.groups.gap, current.groups.gap),
    },
    skills: ratio(base.skills, current.skills),
    sources: ratio(base.sources, current.sources),
    calculations: ratio(base.calculations, current.calculations),
    calls: difference(base.calls, current.calls),
    durationMs: difference(base.durationMs, current.durationMs),
    failures: reasons.map((reason) => ({
      reason,
      ...difference(baseFailures.get(reason) ?? 0, currentFailures.get(reason) ?? 0),
    })),
    results,
  };
}

/** Private operator use. Never expose validation exceptions containing source material. */
export function compareEvaluations(
  personaId: unknown,
  base: Round,
  current: Round,
): ReturnType<typeof compare> {
  try {
    return compare(personaId, base, current);
  } catch {
    throw new Error("Incompatible evaluation inputs");
  }
}

async function read(path: string, maxMiB: number): Promise<unknown> {
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxMiB * 1024 * 1024)
      throw new Error("Invalid evaluation file");
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) throw new Error("Incomplete input");
      offset += bytesRead;
    }
    return JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes)) as unknown;
  } finally {
    await file.close();
  }
}

async function main() {
  const [baseManifest, baseReport, currentManifest, currentReport, output, ...extra] =
    process.argv.slice(2);
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.PERSONA_AI_EVAL_ENABLED !== "true" ||
    !baseManifest ||
    !baseReport ||
    !currentManifest ||
    !currentReport ||
    !output ||
    extra.length
  )
    throw new Error("Explicit operator configuration required");
  const comparison = compareEvaluations(
    process.env.PERSONA_AI_PERSONA_ID,
    { manifest: await read(baseManifest, 4), report: await read(baseReport, 16) },
    { manifest: await read(currentManifest, 4), report: await read(currentReport, 16) },
  );
  await writeFile(output, JSON.stringify(comparison, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  const { attempts, regressedAttempts, aiAccepted } = comparison;
  process.stdout.write(
    JSON.stringify({ attempts, regressedAttempts, rejected: Number(!aiAccepted.current) }) + "\n",
  );
  if (regressedAttempts || !aiAccepted.current) process.exitCode = 1;
}
if (import.meta.main)
  void main().catch(() => {
    process.stderr.write('{"errors":1}\n');
    process.exitCode = 2;
  });
