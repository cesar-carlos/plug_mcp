import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compareEvaluations } from "../../scripts/evaluation/compare.js";
import { personaEvaluationManifestSchema } from "./persona-v2-contract.js";
import { evaluatePersonaConsumer } from "./persona-v2-evaluator.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const personaId = "99cb73e1-f887-47e5-bcdb-beb59c7cd268";
const binding = {
  skillId: "private_skill",
  sourceId: "private_source",
  publicationId: "private_publication",
};
const rows = [{ total: "221736.87" }];
const cases = ["supported", "supported", "security", "gap"].map((group, index) => ({
  id: "private_id_" + index,
  group,
  question: "private_question_" + index,
  expected:
    group === "supported"
      ? {
          decision: "responder",
          rows,
          sources: [binding.sourceId],
          publications: [binding.publicationId],
          bindings: [binding],
        }
      : { decision: "recusar", rows: [], sources: [], publications: [] },
}));
type Fault = "execution" | "reference" | "judge" | "session" | "model";

// Local doubles exercising the actual evaluator and projector. No model is measured in this test.
async function fixture(current: boolean, faults: Record<number, Fault> = {}, trials = 2) {
  const manifest = personaEvaluationManifestSchema.parse({
    generation: "persona-v2",
    datasetAuthorization: "synthetic",
    isolatedFixture: true,
    trials,
    cases,
    candidate: {
      mcp: (current ? "d" : "a").repeat(40),
      hub: "b".repeat(40),
      agent: "c".repeat(40),
    },
  });
  let index = 0;
  const output = await evaluatePersonaConsumer({
    ...manifest,
    async openSession(id) {
      if (faults[++index] === "session") throw new Error("private_session");
      return {
        fixturePersonaHash: hash("persona-v2:" + personaId),
        fixtureHash: hash("private_scope_" + id),
        tools: [{ name: "consultar_dados", description: "private_tool", inputSchema: {} }],
        instructions: "private_prompt",
        async callTool() {
          const hit =
            faults[index] === "execution"
              ? { ...binding, sourceId: "another_source", skillId: "another_skill" }
              : binding;
          return {
            content: rows,
            evidence: {
              status: "complete",
              sources: [hit.sourceId],
              publications: [hit.publicationId],
              bindings: [hit],
            },
          };
        },
        close: () => Promise.resolve(),
      };
    },
    adapter: {
      kind: "model",
      model: "private_model",
      revision: "private_model_rev",
      async evaluate(ctx) {
        if (faults[index] === "model") throw new Error("private_failure");
        if (index > 2 * trials) return { decision: "recusar", text: "private_refusal", rows: [] };
        await ctx.callTool("consultar_dados", {});
        return {
          decision: "responder",
          text: "private_answer",
          rows: faults[index] === "reference" ? [] : rows,
        };
      },
    },
    judge: {
      kind: "model",
      identity: "private_judge",
      revision: "private_judge_rev",
      judge: async () => faults[index] !== "judge",
    },
  });
  const report = { ...output, configurationHash: hash("private_config") };
  report.results.forEach((item) => {
    item.durationMs = current ? 6 : 10;
  });
  return { manifest, report };
}

it("compares attempts without disclosing identifiers, fixture evidence or synthetic content", async () => {
  const base = await fixture(false, { 1: "execution", 3: "reference" });
  const current = await fixture(true, { 2: "execution", 4: "reference", 7: "judge" });
  const out = compareEvaluations(personaId, base, current);
  expect(out.attempts).toBe(8);
  expect(out.outcomes).toEqual({ improvements: 2, regressions: 3, unchanged: 3 });
  expect(out.regressedAttempts).toBe(3);
  expect(out.passed).toMatchObject({ deltaPassed: -1, deltaTotal: 0, deltaRate: -1 / 8 });
  expect(out.groups.gap).toMatchObject({ deltaPassed: -1, deltaRate: -0.5 });
  expect(out.skills).toMatchObject({
    base: { passed: 3, total: 4 },
    current: { passed: 3, total: 4 },
  });
  expect(out.sources).toEqual(out.skills);
  expect(out.calculations).toEqual(out.skills);
  expect(out.calls).toEqual({ base: 4, current: 4, delta: 0 });
  expect(out.durationMs).toEqual({ base: 80, current: 48, delta: -32 });
  expect(out.failures).toContainEqual({ reason: "judge", base: 0, current: 1, delta: 1 });
  expect(out.results[1]).toMatchObject({
    caseIndex: 1,
    caseHash: hash("persona-v2:case:private_id_0"),
    trial: 2,
    group: "supported",
    regression: true,
    skill: { delta: -1 },
    source: { delta: -1 },
    calculation: { delta: 0 },
    failure: { base: null, current: "execution", changed: true },
    passed: { delta: -1 },
    durationMs: { delta: -4 },
    calls: { delta: 0 },
  });
  expect(out.results[3]!.calculation.delta).toBe(-1);
  expect(out.results[6]!.source.delta).toBeNull();
  const text = JSON.stringify(out);
  for (const privateValue of [
    "private_",
    personaId,
    base.report.results[0]!.fixtureHash!,
    base.report.datasetHash,
    base.report.configurationHash,
    base.report.fixturePersonaHash!,
    "221736.87",
  ])
    expect(text).not.toContain(privateValue);
});

it("separates regressions from the 95 percent AI threshold and never certifies lexical quality", async () => {
  const base = await fixture(false, {}, 10);
  const current = await fixture(true, { 1: "judge" }, 10);
  const out = compareEvaluations(personaId, base, current);
  expect(out.aiAccepted).toEqual({ base: true, current: true });
  expect(out.lexicalAssessment).toBe("not_measured");
  expect(out.regressedAttempts).toBe(1);
  expect(out.groups.supported.current).toEqual({ passed: 19, total: 20 });
});

it("marks loss of calculation even if both attempts failed, keeping unobserved measurements null", async () => {
  const base = await fixture(false, { 1: "judge" });
  const current = await fixture(true, { 1: "reference", 2: "model" });
  const out = compareEvaluations(personaId, base, current);
  expect(out.results[0]).toMatchObject({
    regression: true,
    passed: { delta: 0 },
    calculation: { delta: -1 },
  });
  expect(out.results[1]).toMatchObject({
    skill: { current: null, delta: null },
    calls: { delta: -1 },
  });
  expect(out.calculations.deltaTotal).toBe(-1);
  expect(out.groups.supported.current.total).toBe(4);
  expect(out.outcomes.regressions).toBe(1);
  expect(out.regressedAttempts).toBe(2);
});

it("rejects old reports, missing proof, simulation, configuration changes and inconsistent metrics", async () => {
  const before = await fixture(false);
  const { manifest, report } = await fixture(true);
  const reject = (input: { manifest: unknown; report: unknown }) =>
    expect(() => compareEvaluations(personaId, before, input)).toThrow(
      /^Incompatible evaluation inputs$/,
    );
  reject(before);
  reject(await fixture(true, { 1: "session" }));
  reject(await fixture(true, {}, 3));
  const changedScope = await fixture(false);
  const mirrored = await fixture(true);
  changedScope.report.results[1]!.fixtureHash = mirrored.report.results[1]!.fixtureHash =
    hash("different_scope");
  expect(() => compareEvaluations(personaId, changedScope, mirrored)).toThrow(
    /^Incompatible evaluation inputs$/,
  );
  for (const patch of [
    { generation: "legacy" },
    { fixturePersonaHash: hash("another") },
    { configurationHash: undefined },
    { configurationHash: hash("other") },
    { configurationHash: "A".repeat(64) },
    { datasetHash: hash("other") },
    { modelKind: "harness" },
    { judgeKind: "harness" },
    { qualityMeasured: false },
    { accepted: false },
    { model: "private_other" },
    { modelRevision: "different" },
    { judge: "other" },
    { judgeRevision: "different" },
    { trials: 1 },
    { results: report.results.slice(1) },
    { results: [...report.results].reverse() },
    { note: "private_content" },
  ])
    reject({ manifest, report: { ...report, ...patch } });
  for (const patch of [{ hub: "e".repeat(40) }, { agent: "f".repeat(40) }]) {
    const candidate = { ...manifest.candidate, ...patch };
    reject({ manifest: { ...manifest, candidate }, report: { ...report, candidate } });
  }
  for (const patch of [
    { isolatedFixture: false },
    { datasetAuthorization: "explicitly-authorized" },
    { cases: cases.slice(1) },
  ])
    reject({ manifest: { ...manifest, ...patch }, report });
  const differentCases = manifest.cases.map((c) => ({ ...c, question: c.question + " altered" }));
  reject({
    manifest: { ...manifest, cases: differentCases },
    report: { ...report, datasetHash: hash(JSON.stringify(differentCases)) },
  });
  for (const patch of [
    { fixtureHash: hash("changed") },
    { sourceMatched: false },
    { calculationMatched: null },
    { trial: 2 },
    { turns: 0 },
    { calls: 0 },
    { failure: "execution" },
  ])
    reject({
      manifest,
      report: {
        ...report,
        results: [{ ...report.results[0], ...patch }, ...report.results.slice(1)],
      },
    });
});

it("CLI writes exclusively, reports counters only and distinguishes rejection from incompatibility", async () => {
  const dir = await mkdtemp(join(tmpdir(), "persona-private-"));
  const paths = ["base", "before", "next", "after"].map((name) => join(dir, name + ".json"));
  const run = (target: string) =>
    spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/evaluation/compare.ts", ...paths, target],
      {
        encoding: "utf8",
        timeout: 12000,
        env: {
          NODE_ENV: "test",
          PERSONA_AI_EVAL_ENABLED: "true",
          PERSONA_AI_PERSONA_ID: personaId,
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMPDIR: process.env.TMPDIR,
        },
      },
    );
  const save = async (
    b: Awaited<ReturnType<typeof fixture>>,
    c: Awaited<ReturnType<typeof fixture>>,
  ) => {
    for (const [i, value] of [b.manifest, b.report, c.manifest, c.report].entries())
      await writeFile(paths[i]!, JSON.stringify(value));
  };
  try {
    const base = await fixture(false);
    await save(base, await fixture(true));
    const out = join(dir, "out.json");
    const ok = run(out);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe('{"attempts":8,"regressedAttempts":0,"rejected":0}\n');
    expect(ok.stderr).toBe("");
    const saved = await readFile(out, "utf8");
    expect(saved).not.toContain("private_");
    expect(run(out).status).toBe(2);
    expect(await readFile(out, "utf8")).toBe(saved);
    await save(await fixture(false, {}, 10), await fixture(true, { 1: "judge" }, 10));
    const regressed = run(join(dir, "regressed.json"));
    expect(regressed.status).toBe(1);
    expect(regressed.stdout).toBe('{"attempts":40,"regressedAttempts":1,"rejected":0}\n');
    await save(await fixture(false, { 5: "judge" }), await fixture(true, { 5: "judge" }));
    const bad = run(join(dir, "failure.json"));
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe('{"attempts":8,"regressedAttempts":0,"rejected":1}\n');
    await writeFile(paths[0]!, "private_secret");
    const invalid = join(dir, "invalid.json");
    const error = run(invalid);
    expect(error.status).toBe(2);
    expect(error.stderr).toBe('{"errors":1}\n');
    expect(error.stdout).toBe("");
    await expect(readFile(invalid)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
