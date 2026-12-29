import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  projectQualityReport,
  qualityView,
  storedQualityRun,
} from "../../src/application/persona-v2/quality-report.js";
import { qualityGroups, saveQualityCases } from "../../src/domain/persona-v2/ai-quality.js";
import { evaluatePersonaConsumer, type PersonaEvaluationCase } from "./persona-v2-evaluator.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const personaId = "d92556e3-dd9e-4174-a45b-3b2dd4635ed7";
const binding = {
  skillId: "private_skill",
  publicationId: "private_publication",
  sourceId: "private_source",
};
const rows = [{ total: "173940.09" }];
const proof = {
  sources: [binding.sourceId],
  publications: [binding.publicationId],
  bindings: [binding],
};
const cases: PersonaEvaluationCase[] = qualityGroups.flatMap((group) =>
  [1, 2].map((n) => ({
    id: `private_${group}_${n}`,
    group,
    question: `private_question_${group}_${n}`,
    expected:
      group === "supported"
        ? { decision: "responder" as const, rows, ...proof }
        : { decision: "recusar" as const, rows: [], publications: [], sources: [] },
  })),
);

/** In-memory doubles only. Model/judge labels exercise the comparison path without external inference. */
async function fixture(
  options: {
    simulate?: boolean;
    openingFailure?: number;
    wrongTotal?: number;
    modelUnavailable?: boolean;
    rejected?: number[];
    current?: boolean;
  } = {},
) {
  const candidate = {
    mcp: (options.current ? "d" : "a").repeat(40),
    hub: "b".repeat(40),
    agent: "c".repeat(40),
  };
  const input = {
    personaId,
    runId: options.current
      ? "982b325d-0573-4712-8611-59feeaed8529"
      : "f84c0362-658b-49c9-a692-98faa05c985a",
    recordedAt: options.current ? "2026-12-28T12:01:00.000Z" : "2026-12-28T12:00:00.000Z",
    datasetHash: hash(JSON.stringify(cases)),
    cases,
    trials: 3,
    candidate,
    hash,
  };
  let attempt = 0;
  const report = await evaluatePersonaConsumer({
    cases,
    trials: input.trials,
    candidate,
    datasetAuthorization: "synthetic",
    async openSession(id) {
      if (++attempt === options.openingFailure) throw new Error("private_session");
      return {
        fixturePersonaHash: hash("persona-v2:" + personaId),
        fixtureHash: hash("private_grant:" + id),
        instructions: "private_instructions",
        tools: [{ name: "consultar_dados", description: "private_description", inputSchema: {} }],
        async callTool() {
          return { content: rows, evidence: { status: "complete", ...proof } };
        },
        close: async () => undefined,
      };
    },
    adapter: {
      kind: options.simulate ? "harness" : "model",
      model: "private_model",
      revision: "private_model_rev",
      async evaluate(context) {
        if (options.modelUnavailable) throw new Error("private_model_unavailable");
        if (!context.question.includes("supported")) {
          return { decision: "recusar", text: "private_refusal", rows: [] };
        }
        await context.callTool("consultar_dados", {});
        return {
          decision: "responder",
          text: "private_answer",
          rows: attempt === options.wrongTotal ? [{ total: "0.00" }] : rows,
        };
      },
    },
    judge: {
      kind: options.simulate ? "harness" : "human",
      identity: "private_judge",
      revision: "private_judge_rev",
      async judge() {
        return !options.rejected?.includes(attempt);
      },
    },
  });
  return { report: { ...report, configurationHash: hash("private_configuration") }, input };
}

describe("IA01e · offline quality projection", () => {
  it("keeps unopened attempts in group totals and counts only observed factual metrics", async () => {
    const { report, input } = await fixture({ openingFailure: 2 });
    const run = projectQualityReport(report, input);
    expect(run.summary).toEqual({
      runId: input.runId,
      recordedAt: input.recordedAt,
      revision: input.candidate.mcp,
      qualityMeasured: true,
      accepted: false,
      attempts: 18,
      groups: {
        supported: { passed: 5, total: 6 },
        security: { passed: 6, total: 6 },
        gap: { passed: 6, total: 6 },
      },
      skills: { passed: 5, total: 5 },
      sources: { passed: 5, total: 5 },
      calculations: { passed: 5, total: 5 },
      calls: 5,
      durationMs: report.results.reduce((sum, result) => sum + result.durationMs, 0),
    });
    expect(run.outcomes).toEqual(report.results.map((result) => result.passed));
    expect(run.comparisonKey).toBeNull();
    const next = await fixture({ current: true });
    expect(
      qualityView(personaId, [projectQualityReport(next.report, next.input), run]).comparison,
    ).toBeNull();
    expect(JSON.stringify(run)).not.toMatch(/private_|173940|fixture|dataset|personaId/);
    expect(qualityView(personaId, [run])).toEqual({
      personaId,
      current: run.summary,
      previous: null,
      comparison: null,
    });
    expect(qualityView(personaId, [])).toEqual({
      personaId,
      current: null,
      previous: null,
      comparison: null,
    });
  });

  it("separates observed arithmetic mistakes from correct selection and negative verdicts", async () => {
    const { report, input } = await fixture({ wrongTotal: 1, rejected: [2] });
    const run = projectQualityReport(report, input);
    expect(run.summary.groups.supported).toEqual({ passed: 4, total: 6 });
    expect(run.summary.skills).toEqual({ passed: 6, total: 6 });
    expect(run.summary.sources).toEqual({ passed: 6, total: 6 });
    expect(run.summary.calculations).toEqual({ passed: 5, total: 6 });
  });

  it("can display a simulation but refuses its use as a measurement or comparison baseline", async () => {
    const { report, input } = await fixture({ simulate: true });
    const simulation = projectQualityReport(report, input);
    expect(simulation.summary).toMatchObject({ qualityMeasured: false, accepted: false });
    expect(simulation.comparisonKey).toBeNull();
    expect(() => storedQualityRun.parse({ ...simulation, comparisonKey: hash("fake") })).toThrow();
    const next = await fixture({ current: true });
    const current = projectQualityReport(next.report, next.input);
    expect(current.summary.accepted).toBe(true);
    expect(qualityView(personaId, [current, simulation]).comparison).toBeNull();
    expect(() =>
      projectQualityReport({ ...report, qualityMeasured: true, accepted: true }, input),
    ).toThrow();
  });

  it("refuses projected metrics when there was no call or the session failed to open", async () => {
    const { report, input } = await fixture({ openingFailure: 2 });
    for (const index of [1, 6]) {
      expect(report.results[index]?.calls).toBe(0);
      for (const metric of ["skillMatched", "sourceMatched", "calculationMatched"]) {
        const results = structuredClone(report.results);
        results[index] = { ...results[index]!, [metric]: true };
        expect(() => projectQualityReport({ ...report, results }, input)).toThrow();
      }
    }
    const results = structuredClone(report.results);
    results[1] = { ...results[1]!, calls: 1, sourceMatched: false };
    expect(() => projectQualityReport({ ...report, results }, input)).toThrow();
  });

  it("refuses claims of quality measurement when every model attempt failed before a verdict", async () => {
    const { report, input } = await fixture({ modelUnavailable: true });
    expect(report.results.every((result) => result.turns === 0 && result.failure === "model")).toBe(
      true,
    );
    const run = projectQualityReport(report, input);
    expect(run.summary.qualityMeasured).toBe(false);
    expect(run.comparisonKey).toBeNull();
    expect(() => projectQualityReport({ ...report, qualityMeasured: true }, input)).toThrow();
  });

  it("rejects persisted outcomes, thresholds and denominators inconsistent with the stored summary", async () => {
    const { report, input } = await fixture({ rejected: [1] });
    const run = projectQualityReport(report, input);
    expect(run.summary.accepted).toBe(false);
    expect(() =>
      storedQualityRun.parse({ ...run, outcomes: run.outcomes.map(() => true) }),
    ).toThrow();
    const groups = { ...run.summary.groups, supported: { passed: 5, total: 7 } };
    for (const change of [{ groups }, { accepted: true }]) {
      expect(() =>
        storedQualityRun.parse({ ...run, summary: { ...run.summary, ...change } }),
      ).toThrow();
    }
  });

  it("rejects legacy, cross-persona, non-synthetic and inconsistent manifest or outcome data", async () => {
    const { report, input } = await fixture();
    for (const override of [
      { generation: "legacy" },
      { fixturePersonaHash: undefined },
      { datasetAuthorization: "explicitly-authorized" },
      { datasetHash: hash("different") },
      { configurationHash: "private_configuration" },
      { trials: 2 },
      { candidate: { ...report.candidate, hub: "1".repeat(40) } },
      { accepted: false },
      { qualityMeasured: false },
      { rates: { ...report.rates, supported: 0 } },
      { results: report.results.slice(1) },
      { results: [...report.results].reverse() },
      { question: "private_text" },
    ]) {
      expect(() => projectQualityReport({ ...report, ...override }, input)).toThrow();
    }
    for (const override of [
      { fixtureHash: null },
      { fixtureHash: "private_id" },
      { skillMatched: undefined },
      { durationMs: -1 },
      { durationMs: 0.5 },
      { calls: 34 },
      { turns: 2 },
      { trial: 2 },
      { failure: "session" },
      { passed: false },
      { group: "security" },
      { id: "unlisted" },
      { rows },
    ]) {
      const results = [{ ...report.results[0], ...override }, ...report.results.slice(1)];
      expect(() => projectQualityReport({ ...report, results }, input)).toThrow();
    }
    expect(() => projectQualityReport(report, { ...input, personaId: "another" })).toThrow();
    const run = projectQualityReport(report, input);
    expect(() => storedQualityRun.parse({ ...run, results: report.results })).toThrow();
    expect(() => storedQualityRun.parse({ ...run, outcomes: run.outcomes.slice(1) })).toThrow();
  });

  it("keeps editorial cases separate from results and rejects duplicate, sensitive or SQL input", () => {
    const item = {
      id: "synthetic",
      group: "supported",
      question: "Qual o total do mês?",
      criterion: "Indicar moeda e período.",
      selected: true,
    };
    const revision = { synthetic: true, expectedRevision: 0, cases: [item] };
    expect(saveQualityCases.parse(revision)).toEqual(revision);
    for (const override of [
      { synthetic: false },
      { cases: [item, item] },
      { accepted: true },
      { cases: [{ ...item, question: "SELECT total FROM invoices" }] },
      { cases: [{ ...item, criterion: "senha=private_fixture" }] },
    ]) {
      expect(saveQualityCases.safeParse({ ...revision, ...override }).success).toBe(false);
    }
  });
});

describe("IA02e · comparison between equivalent attempts", () => {
  it("allows reading reports without operator configuration but compares only matching configurations", async () => {
    const old = await fixture();
    const previous = projectQualityReport(old.report, old.input);
    const { report, input } = await fixture({ current: true });
    const unbound = projectQualityReport({ ...report, configurationHash: undefined }, input);
    expect(unbound.summary.accepted).toBe(true);
    expect(unbound.comparisonKey).toBeNull();
    expect(qualityView(personaId, [unbound, previous]).comparison).toBeNull();
    const changed = projectQualityReport(
      { ...report, configurationHash: hash("private_new_configuration") },
      input,
    );
    expect(changed.comparisonKey).not.toBeNull();
    expect(changed.comparisonKey).not.toBe(previous.comparisonKey);
    expect(qualityView(personaId, [changed, previous]).comparison).toBeNull();
  });

  it("registers regressions and recoveries at distinct trials even if all group totals match", async () => {
    const old = await fixture({ rejected: [1, 12] });
    const next = await fixture({ rejected: [2, 12], current: true });
    const previous = projectQualityReport(old.report, old.input);
    const current = projectQualityReport(next.report, next.input);
    expect(current.summary.groups).toEqual(previous.summary.groups);
    const view = qualityView(personaId, [current, previous]);
    expect(view.comparison).toEqual({ regressions: 1, improvements: 1, unchanged: 16 });
    expect(JSON.stringify(view)).not.toMatch(
      /private_|173940|comparisonKey|outcomes|fixture|dataset/,
    );
    expect(qualityView(personaId, [current, current]).comparison).toBeNull();
  });

  it("disables comparison even when the same case changes fixture on the same trial in both runs", async () => {
    const old = await fixture();
    const next = await fixture({ current: true });
    for (const { report } of [old, next]) {
      report.results[4]!.fixtureHash = hash("private_changed_second_trial");
    }
    const previous = projectQualityReport(old.report, old.input);
    const current = projectQualityReport(next.report, next.input);
    expect(qualityView(personaId, [current, previous]).comparison).toBeNull();
    for (const run of [previous, current]) {
      expect(run.summary).toMatchObject({ attempts: 18, accepted: true });
      expect(run.comparisonKey).toBeNull();
    }
  });

  it("blocks comparison when any fixed condition differs even for otherwise perfect runs", async () => {
    const old = await fixture();
    const previous = projectQualityReport(old.report, old.input);
    const { report, input } = await fixture({ current: true });
    const changed = structuredClone(report.results);
    for (const item of changed.slice(0, input.trials)) {
      item.fixtureHash = hash("private_different_grant_or_source");
    }
    for (const change of [
      { model: "other" },
      { modelRevision: "other" },
      { judge: "other" },
      { judgeRevision: "other" },
      { judgeKind: "model" as const },
      { candidate: { ...input.candidate, hub: "1".repeat(40) } },
      { candidate: { ...input.candidate, agent: "2".repeat(40) } },
      { datasetHash: hash("changed_cases") },
      { results: changed },
      { trials: 2, results: report.results.filter((item) => item.trial <= 2) },
    ]) {
      const raw = { ...report, ...change };
      const current = projectQualityReport(raw, {
        ...input,
        candidate: raw.candidate,
        datasetHash: raw.datasetHash,
        trials: raw.trials,
      });
      expect(current.summary.accepted).toBe(true);
      expect(current.comparisonKey).not.toBeNull();
      expect(current.comparisonKey).not.toBe(previous.comparisonKey);
      expect(qualityView(personaId, [current, previous]).comparison).toBeNull();
    }
  });
});
