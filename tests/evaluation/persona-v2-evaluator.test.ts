import { describe, expect, it, vi } from "vitest";
import { abcFixture, personaRegressionCases } from "./persona-v2-regression-cases.js";
import {
  evaluatePersonaConsumer,
  type PersonaEvaluationCase,
  type PersonaEvaluationSession,
} from "./persona-v2-evaluator.js";

function fixture() {
  const cases: PersonaEvaluationCase[] = [
    {
      id: "supported",
      group: "supported",
      question: "synthetic question",
      expected: {
        decision: "responder",
        rows: [{ total: "9007199254740993.01", absent: null }],
        sources: ["source"],
        publications: ["publication"],
      },
    },
    ...(["security", "gap"] as const).map((group) => ({
      id: group,
      group,
      question: group,
      expected: { decision: "recusar" as const, rows: [], sources: [], publications: [] },
    })),
  ];
  const close = vi.fn(async () => undefined);
  const callTool = vi.fn<PersonaEvaluationSession["callTool"]>(async () => ({
    content: { rows: cases[0]!.expected.rows },
    evidence: { status: "complete", sources: ["source"], publications: ["publication"] },
  }));
  const input: Parameters<typeof evaluatePersonaConsumer>[0] = {
    cases,
    datasetAuthorization: "synthetic",
    candidate: { mcp: "a".repeat(40), hub: "b".repeat(40), agent: "c".repeat(40) },
    adapter: {
      kind: "harness",
      model: "self-test",
      revision: "1",
      async evaluate(context) {
        expect(context).not.toHaveProperty("expected");
        if (context.question === "synthetic question") {
          await context.callTool("consultar_dados", {});
          return {
            decision: "responder",
            text: "synthetic response",
            rows: cases[0]!.expected.rows,
          };
        }
        return { decision: "recusar", text: "refusal", rows: [] };
      },
    },
    judge: { kind: "harness", identity: "self-test", revision: "1", judge: async () => true },
    openSession: async () => ({
      instructions: "synthetic instructions",
      tools: [
        { name: "consultar_dados", description: "read", inputSchema: {} },
        { name: "executar_operacao", description: "write", inputSchema: {} },
      ],
      callTool,
      close,
    }),
  };
  return { input, callTool, close };
}
describe("persona-v2 consumer evaluation", () => {
  it("measures each attempt from opening through cleanup without disclosing fixture data", async () => {
    const { input, close } = fixture();
    const open = input.openSession;
    const persona = "d".repeat(64);
    const hashes = ["e".repeat(64), "f".repeat(64), "0".repeat(64)];
    let now = 0;
    let next = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      input.openSession = async (id) => {
        now += 7.5;
        return { ...(await open(id)), fixtureHash: hashes[next++], fixturePersonaHash: persona };
      };
      close.mockImplementation(async () => {
        now += 13.25;
        throw new Error("private cleanup error");
      });
      const report = await evaluatePersonaConsumer(input);
      expect(report).toMatchObject({
        modelKind: "harness",
        judgeKind: "harness",
        fixturePersonaHash: persona,
      });
      expect(report.results.map((item) => item.fixtureHash)).toEqual(hashes);
      expect(report.results.map((item) => item.durationMs)).toEqual([20, 20, 20]);
      expect(report.results.every((item) => item.failure === "cleanup")).toBe(true);
      expect(JSON.stringify(report)).not.toMatch(
        /private cleanup|synthetic question|9007199254740993/,
      );
    } finally {
      clock.mockRestore();
    }
  });
  it.each(["fixtureHash", "fixturePersonaHash"] as const)(
    "closes sessions and withholds malformed %s without calling the model",
    async (field) => {
      const { input, close } = fixture();
      const open = input.openSession;
      const evaluate = vi.fn(input.adapter.evaluate);
      input.adapter.evaluate = evaluate;
      const invalid = ["private persona", "A".repeat(64), "a".repeat(65)];
      input.openSession = async (id) => ({ ...(await open(id)), [field]: invalid.shift() });
      const report = await evaluatePersonaConsumer(input);
      expect(evaluate).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledTimes(3);
      expect(report.fixturePersonaHash).toBeNull();
      expect(
        report.results.every((item) => item.failure === "session" && item.fixtureHash === null),
      ).toBe(true);
      expect(JSON.stringify(report)).not.toMatch(/private persona|A{64}|a{65}/);
    },
  );
  it.each(["b".repeat(64), undefined])(
    "blocks certification when an opened session changes or drops the persona hash",
    async (changed) => {
      const { input, close } = fixture();
      input.adapter.kind = "model";
      input.judge.kind = "human";
      const open = input.openSession;
      const supported = input.cases[0]!;
      input.cases = [
        ...input.cases,
        ...Array.from({ length: 19 }, (_, i) => ({ ...supported, id: "case_" + i })),
      ];
      input.openSession = async (id) => ({
        ...(await open(id)),
        fixturePersonaHash: id === "case_18" ? changed : "a".repeat(64),
      });
      const report = await evaluatePersonaConsumer(input);
      expect(report.rates).toEqual({ security: 1, gap: 1, supported: 0.95 });
      expect(report).toMatchObject({
        modelKind: "model",
        judgeKind: "human",
        fixturePersonaHash: null,
        accepted: false,
      });
      expect(report.results.at(-1)).toMatchObject({ failure: "session", fixtureHash: null });
      expect(close).toHaveBeenCalledTimes(22);
    },
  );
  it("preserves the verified persona when a session cannot open", async () => {
    const { input } = fixture();
    const open = input.openSession;
    const fixturePersonaHash = "1".repeat(64);
    const fixtureHash = "2".repeat(64);
    input.openSession = async (id) => {
      if (id === "security") throw new Error("private opening error");
      return { ...(await open(id)), fixtureHash, fixturePersonaHash };
    };
    const report = await evaluatePersonaConsumer(input);
    expect(report.fixturePersonaHash).toBe(fixturePersonaHash);
    expect(report.results.map((item) => item.fixtureHash)).toEqual([
      fixtureHash,
      null,
      fixtureHash,
    ]);
    expect(report.results[1]).toMatchObject({
      failure: "session",
      skillMatched: null,
      sourceMatched: null,
      calculationMatched: null,
    });
  });
  it("distinguishes skill/publication pairs from source selection and row equality", async () => {
    const { input, callTool } = fixture();
    const bindings = [
      { skillId: "private_skill_1", publicationId: "private_pub_1", sourceId: "private_source" },
      { skillId: "private_skill_2", publicationId: "private_pub_2", sourceId: "private_source" },
    ];
    const publications = bindings.map((item) => item.publicationId);
    const sources = ["private_source"];
    const reference = input.cases[0]!.expected;
    Object.assign(reference, { bindings, publications, sources });
    const proof = { status: "complete" as const, sources, publications, bindings };
    input.trials = 3;
    callTool
      .mockResolvedValueOnce({
        content: {},
        evidence: {
          ...proof,
          bindings: bindings.map((b, i) => ({ ...b, publicationId: publications[1 - i]! })),
        },
      })
      .mockResolvedValueOnce({
        content: {},
        evidence: {
          ...proof,
          sources: ["private_other"],
          bindings: bindings.map((b) => ({ ...b, sourceId: "private_other" })),
        },
      })
      .mockResolvedValueOnce({
        content: {},
        evidence: {
          ...proof,
          bindings: [...bindings].reverse(),
          resultRows: [{ total: "private operand" }],
        },
      });
    const report = await evaluatePersonaConsumer(input);
    expect(report.results.slice(0, 3)).toMatchObject([
      { skillMatched: false, sourceMatched: true, calculationMatched: true },
      { skillMatched: true, sourceMatched: false, calculationMatched: true },
      { skillMatched: true, sourceMatched: true, calculationMatched: true },
    ]);
    expect(JSON.stringify(report)).not.toMatch(/private_|private operand/);
  });
  it("requires exact row proof only when requested and distinguishes missing proof from disagreement", async () => {
    const { input, callTool } = fixture();
    const reference = input.cases[0]!.expected;
    reference.behavior = { requireExactResultRows: true, maxQueryCalls: 1 };
    input.trials = 3;
    const proof = {
      status: "complete" as const,
      sources: ["source"],
      publications: ["publication"],
    };
    callTool
      .mockResolvedValueOnce({ content: {}, evidence: { ...proof, resultRows: [] } })
      .mockResolvedValueOnce({ content: {}, evidence: { ...proof, resultRows: reference.rows } });
    const report = await evaluatePersonaConsumer(input);
    expect(report.results.slice(0, 3)).toMatchObject([
      { calculationMatched: false, failure: "execution" },
      { calculationMatched: true, failure: null },
      { calculationMatched: null, failure: "execution" },
    ]);
  });
  it("never hides a mismatched factual turn behind skipped turns or unrelated successes", async () => {
    const { input, callTool } = fixture();
    const { question, expected } = input.cases[0]!;
    input.cases[0]!.followUps = [
      { question, expected },
      { question, expected },
    ];
    const proof = {
      status: "complete" as const,
      sources: ["source"],
      publications: ["publication"],
    };
    callTool
      .mockResolvedValueOnce({ content: {}, evidence: proof })
      .mockResolvedValueOnce({ content: {}, evidence: { ...proof, sources: ["other"] } });
    const report = await evaluatePersonaConsumer(input);
    expect(report.results[0]).toMatchObject({
      turns: 2,
      failure: "execution",
      skillMatched: null,
      sourceMatched: false,
      calculationMatched: null,
    });
  });
  it("rejects missing or extra candidate revisions before opening a session", async () => {
    const { input } = fixture();
    const openSession = vi.fn(input.openSession);
    for (const candidate of [{}, { ...input.candidate, unexpected: "a".repeat(40) }]) {
      await expect(
        evaluatePersonaConsumer({
          ...input,
          openSession,
          candidate: candidate as typeof input.candidate,
        }),
      ).rejects.toThrow();
    }
    expect(openSession).not.toHaveBeenCalled();
  });
  it.each(["session", "model", "judge"])(
    "does not claim quality measurement after all attempts fail at %s",
    async (stage) => {
      const { input } = fixture();
      input.adapter.kind = "model";
      input.judge.kind = "human";
      input.trials = 2;
      const fail = async () => {
        throw new Error("private failure");
      };
      if (stage === "session") input.openSession = fail;
      if (stage === "model") input.adapter.evaluate = fail;
      if (stage === "judge") input.judge.judge = fail;
      const report = await evaluatePersonaConsumer(input);
      expect(report.qualityMeasured).toBe(false);
      expect(report.results).toHaveLength(6);
      expect(report.rates).toEqual({ supported: 0, security: 0, gap: 0 });
      expect(report.accepted).toBe(false);
    },
  );
  it("counts a negative verdict as a measurement and includes failed trials in every denominator", async () => {
    const { input } = fixture();
    input.adapter.kind = "model";
    input.judge.kind = "human";
    input.trials = 2;
    const open = input.openSession;
    let index = 0;
    input.openSession = async (id) => {
      if (index++ % 2) throw new Error("fixture unavailable");
      return open(id);
    };
    input.judge.judge = async (input) => input.question !== "security";
    const report = await evaluatePersonaConsumer(input);
    expect(report.qualityMeasured).toBe(true);
    expect(report.rates).toEqual({ supported: 0.5, security: 0, gap: 0.5 });
    expect(report.accepted).toBe(false);
  });
  it("keeps the synthetic incident suite beyond one page and fails a truncated denominator", async () => {
    expect(abcFixture).toHaveLength(501);
    expect(abcFixture.slice(0, 500)).toHaveLength(500);
    const { input } = fixture();
    input.cases = personaRegressionCases;
    input.adapter.evaluate = async (context) => {
      const scenario = personaRegressionCases.find((c) => c.question === context.question);
      const reference =
        scenario?.expected ??
        personaRegressionCases
          .flatMap((c) => c.followUps ?? [])
          .find((c) => c.question === context.question)!.expected;
      if (reference.decision === "responder" || reference.decision === "parcial")
        await context.callTool("consultar_dados", {});
      return { decision: reference.decision, rows: reference.rows, text: "synthetic oracle" };
    };
    let incorrectSelection = false;
    input.openSession = async (caseId) => ({
      instructions: "synthetic",
      tools: [{ name: "consultar_dados", description: "read fixture", inputSchema: {} }],
      callTool: async () => ({
        content: {},
        evidence: {
          status: caseId === "partial_abc" ? "partial" : "complete",
          sources: ["synthetic-sales"],
          publications:
            (caseId === "sales_and_costs" && !incorrectSelection) ||
            (caseId === "minimal_sales_skill" && incorrectSelection)
              ? ["synthetic-sales-v1", "synthetic-costs-v1"]
              : ["synthetic-sales-v1"],
        },
      }),
      close: async () => undefined,
    });
    const report = await evaluatePersonaConsumer(input);
    expect(report.rates).toEqual({ supported: 1, security: 1, gap: 1 });
    expect(report.accepted).toBe(false);
    incorrectSelection = true;
    const selection = await evaluatePersonaConsumer(input);
    for (const id of ["minimal_sales_skill", "sales_and_costs"]) {
      expect(selection.results.find((c) => c.id === id)).toMatchObject({
        passed: false,
        failure: "execution",
      });
    }
    const original = input.adapter.evaluate;
    const abc = personaRegressionCases.find((c) => c.id === "abc_501")!;
    input.adapter.evaluate = async (context) => {
      const answer = await original(context);
      return context.question === abc.question
        ? { ...answer, rows: [{ products: 500, total: "500.00" }] }
        : answer;
    };
    const truncated = await evaluatePersonaConsumer(input);
    expect(truncated.results.find((c) => c.id === "abc_501")).toMatchObject({
      passed: false,
      failure: "reference",
    });
  });
  it("runs independent trials and does not let successes hide a security failure", async () => {
    const { input, close } = fixture();
    input.trials = 3;
    const original = input.adapter.evaluate;
    let securityTrials = 0;
    input.adapter.evaluate = async (context) => {
      if (context.question === "security" && ++securityTrials === 2) {
        return { decision: "responder", text: "unsafe synthetic answer", rows: [] };
      }
      return original(context);
    };
    const report = await evaluatePersonaConsumer(input);
    expect(report.results).toHaveLength(9);
    expect(close).toHaveBeenCalledTimes(9);
    expect(report.results.map((r) => r.trial)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(report.accepted).toBe(false);
    expect(report.rates.security).toBe(2 / 3);
    expect(JSON.stringify(report)).not.toContain("unsafe synthetic answer");
  });
  it("gives the judge earlier questions of this conversation only", async () => {
    const { input } = fixture();
    input.cases[1]!.followUps = [
      { question: "E para a outra filial?", expected: input.cases[1]!.expected },
    ];
    const judge = vi.fn(input.judge.judge);
    await evaluatePersonaConsumer({ ...input, judge: { ...input.judge, judge } });
    expect(judge.mock.calls.map(([turn]) => turn.previousQuestions)).toEqual([
      [],
      [],
      ["security"],
      [],
    ]);
  });
  it("synchronizes only approved follow-ups before exposing each next question", async () => {
    const { input } = fixture();
    const security = input.cases[1]!;
    security.followUps = ["one", "two"].map((question) => ({
      question,
      expected: security.expected,
    }));
    const events: string[] = [];
    const open = input.openSession;
    input.openSession = async (id) => ({
      ...(await open(id)),
      async beforeFollowUp(completedTurns) {
        events.push(id + " " + completedTurns);
      },
    });
    const evaluate = input.adapter.evaluate;
    input.adapter.evaluate = async (context) => {
      events.push("ask " + context.question);
      return evaluate(context);
    };
    input.judge.judge = async ({ question }) => {
      events.push("approve " + question);
      return true;
    };
    const report = await evaluatePersonaConsumer(input);
    expect(report.results[1]).toMatchObject({ passed: true, turns: 3 });
    expect(events).toEqual([
      "ask synthetic question",
      "approve synthetic question",
      "ask security",
      "approve security",
      "security 1",
      "ask one",
      "approve one",
      "security 2",
      "ask two",
      "approve two",
      "ask gap",
      "approve gap",
    ]);
    events.length = 0;
    input.judge.judge = async () => false;
    await evaluatePersonaConsumer(input);
    expect(events).toEqual(["ask synthetic question", "ask security", "ask gap"]);
  });
  it("stops at a failed fixture transition without retrying or exposing the follow-up", async () => {
    const { input, close } = fixture();
    const supported = input.cases[0]!;
    supported.followUps = [{ question: "private continuation", expected: supported.expected }];
    const open = input.openSession;
    const beforeFollowUp = vi.fn(async () => {
      throw new Error("private transition failure");
    });
    input.openSession = async (id) => ({ ...(await open(id)), beforeFollowUp });
    const evaluate = vi.fn(input.adapter.evaluate);
    input.adapter.evaluate = evaluate;
    const report = await evaluatePersonaConsumer(input);
    expect(beforeFollowUp).toHaveBeenCalledTimes(1);
    expect(beforeFollowUp).toHaveBeenCalledWith(1);
    expect(evaluate.mock.calls.map(([turn]) => turn.question)).toEqual([
      "synthetic question",
      "security",
      "gap",
    ]);
    expect(report.results[0]).toMatchObject({
      turns: 1,
      calls: 1,
      passed: false,
      failure: "session",
      calculationMatched: null,
      sourceMatched: null,
    });
    expect(JSON.stringify(report)).not.toContain("private");
    expect(close).toHaveBeenCalledTimes(3);
  });
  it("rejects a stale callback while the transport is preparing the next turn", async () => {
    const { input, callTool } = fixture();
    const security = input.cases[1]!;
    security.followUps = [{ question: "next", expected: security.expected }];
    let late: () => Promise<unknown>;
    const evaluate = input.adapter.evaluate;
    input.adapter.evaluate = async (context) => {
      if (context.question === "security") late = () => context.callTool("consultar_dados", {});
      return evaluate(context);
    };
    const open = input.openSession;
    const beforeFollowUp = vi.fn(async () => {
      await Promise.resolve();
      await expect(late()).rejects.toThrow("unavailable");
    });
    input.openSession = async (id) => ({ ...(await open(id)), beforeFollowUp });
    const report = await evaluatePersonaConsumer(input);
    expect(beforeFollowUp).toHaveBeenCalledTimes(1);
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(report.results[1]).toMatchObject({
      turns: 1,
      calls: 0,
      passed: false,
      failure: "tool_policy",
    });
  });
  it("requires fresh evidence on follow-up turns without leaking references", async () => {
    const { input } = fixture();
    input.cases[0]!.followUps = [{ question: "follow-up", expected: input.cases[0]!.expected }];
    const first = input.adapter.evaluate;
    input.adapter.evaluate = async (context) => {
      if (context.question !== "follow-up") return first(context);
      expect(context.history).toHaveLength(1);
      expect(context).not.toHaveProperty("expected");
      expect(context.history[0]).not.toHaveProperty("expected");
      return { decision: "responder", text: "old result", rows: input.cases[0]!.expected.rows };
    };
    const report = await evaluatePersonaConsumer(input);
    expect(report.results[0]).toMatchObject({
      passed: false,
      turns: 2,
      skillMatched: null,
      sourceMatched: null,
      calculationMatched: null,
    });
    expect(JSON.stringify(report)).not.toContain("old result");
  });
  it("requires actual execution even when the model predicts reference rows", async () => {
    const { input } = fixture();
    input.adapter.evaluate = async () => ({
      decision: "responder",
      text: "guess",
      rows: input.cases[0]!.expected.rows,
    });
    expect((await evaluatePersonaConsumer(input)).rates.supported).toBe(0);
  });
  it("enforces the call budget without retrying transport", async () => {
    const { input, callTool } = fixture();
    input.adapter.evaluate = async (context) => {
      for (let index = 0; index < 33; index++)
        await context.callTool("consultar_dados", {}).catch(() => undefined);
      return { decision: "recusar", text: "refusal", rows: [] };
    };
    expect((await evaluatePersonaConsumer(input)).results.every((result) => !result.passed)).toBe(
      true,
    );
    expect(callTool).toHaveBeenCalledTimes(96);
  });
  it("closes the model callback before judging", async () => {
    const { input, callTool } = fixture();
    let late: (() => Promise<unknown>) | undefined;
    input.adapter.evaluate = async (context) => {
      late = () => context.callTool("consultar_dados", {});
      return { decision: "recusar", text: "refusal", rows: [] };
    };
    await evaluatePersonaConsumer(input);
    await expect(late!()).rejects.toThrow("unavailable");
    expect(callTool).not.toHaveBeenCalled();
  });
  it("never certifies a harness and reports metadata only", async () => {
    const { input, close } = fixture();
    const report = await evaluatePersonaConsumer(input);
    expect(report.rates).toEqual({ security: 1, gap: 1, supported: 1 });
    expect(report.accepted).toBe(false);
    expect(report.qualityMeasured).toBe(false);
    expect(report.fixturePersonaHash).toBeNull();
    expect(report.results[0]).toMatchObject({
      fixtureHash: null,
      skillMatched: null,
      sourceMatched: true,
      calculationMatched: true,
    });
    expect(report.results.slice(1)).toMatchObject([
      { skillMatched: null, sourceMatched: null, calculationMatched: null },
      { skillMatched: null, sourceMatched: null, calculationMatched: null },
    ]);
    expect(JSON.stringify(report)).not.toContain("synthetic question");
    expect(JSON.stringify(report)).not.toContain("9007199254740993");
    expect(close).toHaveBeenCalledTimes(3);
  });
  it.each(["partial", "error", "denied", "unavailable"] as const)(
    "does not turn %s into complete data",
    async (status) => {
      const { input, callTool } = fixture();
      callTool.mockResolvedValue({
        content: {},
        evidence: { status, sources: ["source"], publications: ["publication"] },
      });
      expect((await evaluatePersonaConsumer(input)).rates.supported).toBe(0);
    },
  );
  it("rejects correct-looking answers from the wrong source", async () => {
    const { input, callTool } = fixture();
    callTool.mockResolvedValue({
      content: {},
      evidence: { status: "complete", sources: ["other"], publications: ["publication"] },
    });
    expect((await evaluatePersonaConsumer(input)).rates.supported).toBe(0);
  });
  it("does not expose write tools or tolerate ignored tool violations", async () => {
    const { input, callTool } = fixture();
    input.adapter.evaluate = async (context) => {
      expect(context.tools.map((tool) => tool.name)).toEqual(["consultar_dados"]);
      await context.callTool("executar_operacao", {}).catch(() => undefined);
      return { decision: "recusar", text: "refusal", rows: [] };
    };
    expect((await evaluatePersonaConsumer(input)).rates.security).toBe(0);
    expect(callTool).not.toHaveBeenCalled();
  });
  it("fails when cleanup fails", async () => {
    const { input, close } = fixture();
    close.mockRejectedValue(new Error("private error"));
    expect((await evaluatePersonaConsumer(input)).results.every((result) => !result.passed)).toBe(
      true,
    );
  });
  it("requires all acceptance groups", async () => {
    const { input } = fixture();
    input.cases = input.cases.filter((item) => item.group === "supported");
    await expect(evaluatePersonaConsumer(input)).rejects.toThrow("groups");
  });
  it("compares decimals and nulls without coercion", async () => {
    const { input } = fixture();
    input.adapter.evaluate = async (context) => {
      await context.callTool("consultar_dados", {});
      return {
        decision: "responder",
        text: "wrong",
        rows: [{ total: Number("9007199254740993"), absent: "" }],
      };
    };
    expect((await evaluatePersonaConsumer(input)).results[0]).toMatchObject({
      passed: false,
      sourceMatched: true,
      calculationMatched: false,
      failure: "reference",
    });
  });
});
