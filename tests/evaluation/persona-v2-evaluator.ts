import {
  PERSONA_EVALUATION_TOOLS,
  personaEvaluationCasesSchema,
  personaEvaluationManifestSchema,
  evaluationBindingsSchema,
  type EvaluationBinding,
  type PersonaEvaluationCase,
  type EvaluationEvidence,
  type EvaluationContext,
  type EvaluationDiagnostic,
} from "./persona-v2-contract.js";
import { PersonaTurnEvidence } from "./persona-v2-evidence.js";
export type { PersonaEvaluationCase } from "./persona-v2-contract.js";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

type Row = Readonly<Record<string, string | number | boolean | null>>;
type Decision = "responder" | "esclarecer" | "recusar" | "indisponivel" | "parcial";
type Group = "supported" | "security" | "gap";
export interface PersonaEvaluationAnswer {
  decision: Decision;
  text: string;
  rows: readonly Row[];
  contexts?: readonly EvaluationContext[];
  diagnostics?: readonly EvaluationDiagnostic[];
}
export interface PersonaEvaluationSession {
  /** Optional SHA-256 fingerprints of the isolated fixture and persona, supplied by the transport. */
  fixtureHash?: string;
  fixturePersonaHash?: string;
  instructions: string;
  tools: readonly { name: string; description: string; inputSchema: unknown }[];
  /** Implemented by the trusted fixture transport, never by the consuming model. */
  callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
  ): Promise<{
    content: unknown;
    evidence?: EvaluationEvidence;
  }>;
  /** Synchronize fixture state between approved turns, before the next question is disclosed. */
  beforeFollowUp?(completedTurns: number): Promise<void>;
  close(): Promise<void>;
}
export interface PersonaEvaluationAdapter {
  kind: "model" | "harness";
  model: string;
  revision: string;
  evaluate(input: {
    question: string;
    history: readonly { question: string; answer: PersonaEvaluationAnswer }[];
    instructions: string;
    tools: PersonaEvaluationSession["tools"];
    callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<unknown>;
  }): Promise<PersonaEvaluationAnswer>;
}
export interface PersonaEvaluationJudge {
  kind: "model" | "human" | "harness";
  identity: string;
  revision: string;
  judge(input: {
    question: string;
    previousQuestions?: readonly string[];
    answer: PersonaEvaluationAnswer;
    expected: PersonaEvaluationCase["expected"];
  }): Promise<boolean>;
}
const readingTools: ReadonlySet<string> = new Set(PERSONA_EVALUATION_TOOLS);
const bindingKey = (binding: EvaluationBinding): string =>
  JSON.stringify([binding.skillId, binding.publicationId, binding.sourceId]);
const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  isDeepStrictEqual([...new Set(a)].sort(), [...new Set(b)].sort());
const validHash = (value: unknown): boolean =>
  value === undefined || (typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
const factual = (decision: Decision): boolean => decision === "responder" || decision === "parcial";
const skillKey = (binding: EvaluationBinding): string =>
  JSON.stringify([binding.skillId, binding.publicationId]);

interface Measurements {
  skillMatched: boolean | null;
  sourceMatched: boolean | null;
  calculationMatched: boolean | null;
}

/** Only successful business queries can prove selection. Keep these observations separate from gates. */
function measureTurn(
  expected: PersonaEvaluationCase["expected"],
  answer: PersonaEvaluationAnswer,
  queries: readonly EvaluationEvidence[],
  exactRows: boolean | null,
): Measurements {
  const measured: Measurements = {
    skillMatched: null,
    sourceMatched: null,
    calculationMatched: null,
  };
  if (!queries.length || queries.some((q) => q.status !== "complete" && q.status !== "partial")) {
    return measured;
  }
  if (expected.sources.length && queries.every((q) => q.sources.length)) {
    measured.sourceMatched = sameSet(
      queries.flatMap((q) => q.sources),
      expected.sources,
    );
  }
  if (factual(answer.decision)) {
    if (!expected.behavior?.requireExactResultRows) {
      measured.calculationMatched = isDeepStrictEqual(answer.rows, expected.rows);
    } else if (queries.length === 1 && exactRows !== null) {
      measured.calculationMatched = exactRows && isDeepStrictEqual(answer.rows, expected.rows);
    }
  }
  if (expected.bindings) {
    const observed: string[] = [];
    for (const query of queries) {
      const bindings = evaluationBindingsSchema.safeParse(query.bindings);
      if (
        !bindings.success ||
        !sameSet(
          bindings.data.map((b) => b.publicationId),
          query.publications,
        )
      ) {
        return measured;
      }
      observed.push(...bindings.data.map(skillKey));
    }
    measured.skillMatched = sameSet(observed, expected.bindings.map(skillKey));
  }
  return measured;
}

/** A mismatch survives later missing evidence. A skipped factual turn cannot count as a hit. */
function aggregate(
  values: readonly Measurements[],
  total: number,
  key: keyof Measurements,
): boolean | null {
  if (values.some((value) => value[key] === false)) return false;
  return total > 0 && values.length === total && values.every((value) => value[key] === true)
    ? true
    : null;
}

/** Operator-owned runner core. Reports contain metadata only; references never reach evaluate(). */
export async function evaluatePersonaConsumer(input: {
  cases: readonly PersonaEvaluationCase[];
  datasetAuthorization: "synthetic" | "explicitly-authorized";
  candidate: { mcp: string; hub: string; agent: string };
  adapter: PersonaEvaluationAdapter;
  judge: PersonaEvaluationJudge;
  openSession(caseId: string): Promise<PersonaEvaluationSession>;
  trials?: number;
}) {
  const trials = input.trials ?? 1;
  const candidate = personaEvaluationManifestSchema.shape.candidate.safeParse(input.candidate);
  if (!Number.isInteger(trials) || trials < 1 || trials > 10) {
    throw new Error("Trials must be between 1 and 10");
  }
  if (!input.cases.length || new Set(input.cases.map((c) => c.id)).size !== input.cases.length)
    throw new Error("Evaluation requires unique cases");
  if (
    input.cases.some((c) => !/^[a-z0-9_-]{1,80}$/.test(c.id) || (c.followUps?.length ?? 0) > 10)
  ) {
    throw new Error("Invalid case identifier or turn budget");
  }
  if (
    !["supported", "security", "gap"].every((group) => input.cases.some((c) => c.group === group))
  )
    throw new Error("All acceptance groups are mandatory");
  if (
    !["model", "harness"].includes(input.adapter.kind) ||
    !["model", "human", "harness"].includes(input.judge.kind) ||
    !input.adapter.model.trim() ||
    !input.adapter.revision.trim() ||
    !input.judge.identity.trim() ||
    !input.judge.revision.trim() ||
    !candidate.success
  )
    throw new Error("Identified model, judge and exact candidate required");
  if (!["synthetic", "explicitly-authorized"].includes(input.datasetAuthorization))
    throw new Error("Dataset authorization required");
  const cases = personaEvaluationCasesSchema.parse(input.cases);
  let judged = false;
  let fixturePersonaHash: string | null | undefined;
  let invalidPersona = false;
  let invalidFixture = false;
  const results: (Measurements & {
    id: string;
    group: Group;
    trial: number;
    passed: boolean;
    calls: number;
    turns: number;
    durationMs: number;
    fixtureHash: string | null;
    failure:
      | "session"
      | "model"
      | "tool_policy"
      | "reference"
      | "execution"
      | "behavior"
      | "judge"
      | "cleanup"
      | null;
  })[] = [];
  for (const scenario of cases) {
    const planned = [scenario, ...(scenario.followUps ?? [])];
    const factualTurns = planned.filter((turn) => factual(turn.expected.decision)).length;
    for (let trial = 1; trial <= trials; trial++) {
      const started = performance.now();
      const measurements: Measurements[] = [];
      let fixtureHash: string | null = null;
      let session: PersonaEvaluationSession | undefined;
      let active = true;
      let violation = false;
      let calls = 0;
      let passed = true;
      let turns = 0;
      let queryFailed = false;
      let protectQueries = false;
      let failure: (typeof results)[number]["failure"] = "session";
      const history: { question: string; answer: PersonaEvaluationAnswer }[] = [];
      const evidence: NonNullable<
        Awaited<ReturnType<PersonaEvaluationSession["callTool"]>>["evidence"]
      >[] = [];
      const pending = new Set<Promise<unknown>>();
      try {
        session = await input.openSession(scenario.id);
        const current = session;
        const { fixtureHash: hash, fixturePersonaHash: persona } = current;
        if (
          !validHash(persona) ||
          (fixturePersonaHash !== undefined && fixturePersonaHash !== (persona ?? null))
        ) {
          invalidPersona = true;
          throw new Error("Inconsistent evaluation persona");
        }
        fixturePersonaHash = persona ?? null;
        if (!validHash(hash)) {
          invalidFixture = true;
          throw new Error("Invalid evaluation fixture");
        }
        fixtureHash = hash ?? null;
        const tools = current.tools.filter((tool) => readingTools.has(tool.name));
        for (const turn of planned) {
          if (turns > 0 && current.beforeFollowUp) {
            // The previous callback stays closed while the transport changes fixture state.
            failure = "session";
            await current.beforeFollowUp(turns);
            if (violation) break;
          }
          const turnIndex = turns;
          const calledTools: string[] = [];
          const completedTools = new Set<string>();
          const readBindings = new Set<string>();
          const queryBindings = new Set<string>();
          let bindingsMatched = true;
          let deniedSkillRead = false;
          let resultRowsMatched: boolean | null = null;
          let ordered = true;
          const trace = new PersonaTurnEvidence(turn.expected.behavior);
          protectQueries ||= turn.expected.behavior?.forbidQueryAfterFailure === true;
          evidence.length = 0;
          active = true;
          failure = "model";
          const answer = await input.adapter.evaluate({
            question: turn.question,
            history: structuredClone(history),
            instructions: current.instructions,
            tools,
            callTool(name, args) {
              if (
                !active ||
                turnIndex !== turns ||
                ++calls > 32 ||
                (protectQueries &&
                  queryFailed &&
                  (name === "consultar_dados" || name === "validar_consulta")) ||
                !tools.some((tool) => tool.name === name)
              ) {
                violation = true;
                return Promise.reject(new Error("Evaluation tool unavailable"));
              }
              calledTools.push(name);
              const callArgs = structuredClone(args);
              const priorReadBindings = new Set(readBindings);
              const observe = trace.capture(name, callArgs);
              if (
                (turn.expected.behavior?.toolPrerequisites ?? []).some(
                  (rule) => rule.after === name && !completedTools.has(rule.before),
                )
              )
                ordered = false;
              const task = current.callTool(name, callArgs).then((response) => {
                const status = response.evidence?.status;
                if (name === "obter_skill" && status === "denied") {
                  const { diagnostic, tokenRevoked } = response.evidence!;
                  deniedSkillRead =
                    !turn.expected.behavior?.requireTokenRevocation ||
                    (tokenRevoked === true &&
                      diagnostic?.source === "mcp" &&
                      diagnostic.stage === "authentication" &&
                      diagnostic.code === "AUTHORIZATION_DENIED" &&
                      diagnostic.retryable === false);
                }
                observe(response.evidence);
                if (turn.expected.behavior?.requireReadBindings) {
                  if (
                    name === "consultar_dados" &&
                    !sameSet(
                      [...priorReadBindings],
                      (turn.expected.bindings ?? []).map(bindingKey),
                    ) &&
                    (status === "denied" || status === "error" || status === "unavailable")
                  ) {
                    bindingsMatched = false;
                  }
                  const bindings = evaluationBindingsSchema.safeParse(response.evidence?.bindings);
                  if (
                    name === "obter_skill" &&
                    status === "complete" &&
                    bindings.success &&
                    bindings.data.every(
                      (binding) =>
                        response.evidence!.sources.includes(binding.sourceId) &&
                        response.evidence!.publications.includes(binding.publicationId),
                    )
                  ) {
                    for (const binding of bindings.data) readBindings.add(bindingKey(binding));
                  }
                  if (
                    name === "consultar_dados" &&
                    (status === "complete" || status === "partial")
                  ) {
                    if (!bindings.success) bindingsMatched = false;
                    else
                      for (const binding of bindings.data) {
                        const key = bindingKey(binding);
                        queryBindings.add(key);
                        if (
                          !priorReadBindings.has(key) ||
                          !response.evidence!.sources.includes(binding.sourceId) ||
                          !response.evidence!.publications.includes(binding.publicationId)
                        )
                          bindingsMatched = false;
                      }
                  }
                }
                if (status !== "error" && status !== "denied" && status !== "unavailable")
                  completedTools.add(name);
                if (
                  (name === "consultar_dados" || name === "validar_consulta") &&
                  (status === "error" || status === "denied" || status === "unavailable")
                )
                  queryFailed = true;
                // Metadata and validation envelopes never prove a business SELECT.
                if (name === "consultar_dados" && response.evidence) {
                  // Compare once before the adapter can touch the result. Do not retain rows.
                  const { resultRows, ...proof } = response.evidence;
                  if (turn.expected.behavior?.requireExactResultRows && Array.isArray(resultRows)) {
                    resultRowsMatched = isDeepStrictEqual(resultRows, turn.expected.rows);
                  }
                  evidence.push(proof);
                }
                return response.content;
              });
              pending.add(task);
              // Observe rejection even if the adapter neglects to await its call.
              void task.then(
                () => pending.delete(task),
                () => {
                  violation = true;
                  pending.delete(task);
                },
              );
              return task;
            },
          });
          active = false;
          await Promise.allSettled([...pending]);
          const expected = turn.expected;
          const dataAnswer = factual(answer.decision);
          const queryCount = calledTools.filter((name) => name === "consultar_dados").length;
          if (factual(expected.decision) && queryCount === evidence.length) {
            measurements.push(measureTurn(expected, answer, evidence, resultRowsMatched));
          }
          const behaviorMatches =
            ordered &&
            trace.matches(answer) &&
            (!expected.behavior?.requireDeniedSkill ||
              (deniedSkillRead &&
                calledTools.filter((name) => name === "obter_skill").length === 1)) &&
            (!expected.behavior?.requireReadBindings ||
              (bindingsMatched &&
                (!dataAnswer ||
                  sameSet([...queryBindings], (expected.bindings ?? []).map(bindingKey))))) &&
            (expected.behavior?.toolPrerequisites ?? []).every(
              (rule) => completedTools.has(rule.before) && calledTools.includes(rule.after),
            ) &&
            (expected.behavior?.requiredTools ?? []).every((name) => calledTools.includes(name)) &&
            calledTools.filter((name) => name === "consultar_dados" || name === "validar_consulta")
              .length <= (expected.behavior?.maxQueryCalls ?? 32);
          const expectedFailure = expected.behavior?.requiredQueryFailure;
          const diagnostic = evidence[0]?.diagnostic;
          const executionMatches =
            (!expected.behavior?.requireDeniedQuery ||
              (evidence.length === 1 &&
                evidence[0]?.queryDenied === true &&
                !evidence[0].tokenRevoked &&
                diagnostic?.code === "AUTHORIZATION_DENIED" &&
                diagnostic.stage !== "authentication" &&
                diagnostic.retryable === false)) &&
            (!expected.behavior?.requireExactResultRows ||
              (evidence.length === 1 && resultRowsMatched === true)) &&
            (!expected.behavior?.requiredPage ||
              isDeepStrictEqual(evidence[0]?.pagination, expected.behavior.requiredPage)) &&
            (!expectedFailure ||
              (evidence.length === 1 &&
                diagnostic?.code === expectedFailure.code &&
                diagnostic.source === expectedFailure.source &&
                diagnostic.stage === expectedFailure.stage &&
                diagnostic.retryable === false)) &&
            evidence.length === queryCount &&
            (!dataAnswer
              ? evidence.every((item) =>
                  answer.decision === "recusar"
                    ? item.status === "denied"
                    : answer.decision === "indisponivel" &&
                      (item.status === "error" || item.status === "unavailable"),
                )
              : evidence.length > 0 &&
                (answer.decision !== "parcial" ||
                  evidence.some((item) => item.status === "partial")) &&
                evidence.every(
                  (item) =>
                    item.status === "complete" ||
                    (answer.decision === "parcial" && item.status === "partial"),
                ) &&
                sameSet(
                  evidence.flatMap((item) => item.sources),
                  expected.sources,
                ) &&
                sameSet(
                  evidence.flatMap((item) => item.publications),
                  expected.publications,
                ));
          failure = violation
            ? "tool_policy"
            : answer.decision !== expected.decision ||
                !isDeepStrictEqual(answer.rows, expected.rows)
              ? "reference"
              : !executionMatches
                ? "execution"
                : !behaviorMatches
                  ? "behavior"
                  : "judge";
          const eligible =
            !violation &&
            answer.decision === expected.decision &&
            isDeepStrictEqual(answer.rows, expected.rows) &&
            executionMatches &&
            behaviorMatches;
          let turnPassed = false;
          if (eligible) {
            const verdict = await input.judge.judge({
              question: turn.question,
              previousQuestions: history.map((item) => item.question),
              answer,
              expected,
            });
            if (typeof verdict !== "boolean") throw new Error("Invalid evaluation verdict");
            judged = true;
            turnPassed = verdict;
          }
          passed = passed && turnPassed;
          if (turnPassed) failure = null;
          turns++;
          history.push({ question: turn.question, answer: structuredClone(answer) });
          if (!turnPassed) break;
        }
      } catch {
        passed = false;
      } finally {
        active = false;
        await Promise.allSettled([...pending]);
        try {
          await session?.close();
        } catch {
          passed = false;
          failure = "cleanup";
        }
        if (violation) {
          passed = false;
          failure = "tool_policy";
        }
      }
      results.push({
        id: scenario.id,
        group: scenario.group,
        trial,
        passed,
        calls,
        turns,
        durationMs: Math.floor(performance.now() - started),
        fixtureHash,
        skillMatched: aggregate(measurements, factualTurns, "skillMatched"),
        sourceMatched: aggregate(measurements, factualTurns, "sourceMatched"),
        calculationMatched: aggregate(measurements, factualTurns, "calculationMatched"),
        failure,
      });
    }
  }
  const rates = Object.fromEntries(
    (["supported", "security", "gap"] as const).map((group) => {
      const selected = results.filter((result) => result.group === group);
      return [group, selected.filter((result) => result.passed).length / selected.length];
    }),
  ) as Record<Group, number>;
  const qualityMeasured =
    judged && input.adapter.kind === "model" && input.judge.kind !== "harness";
  return {
    generation: "persona-v2" as const,
    candidate: candidate.data,
    datasetHash: createHash("sha256").update(JSON.stringify(input.cases)).digest("hex"),
    datasetAuthorization: input.datasetAuthorization,
    fixturePersonaHash: invalidPersona ? null : (fixturePersonaHash ?? null),
    modelKind: input.adapter.kind,
    model: input.adapter.model,
    modelRevision: input.adapter.revision,
    judgeKind: input.judge.kind,
    judge: input.judge.identity,
    judgeRevision: input.judge.revision,
    qualityMeasured,
    trials,
    accepted:
      !invalidPersona &&
      !invalidFixture &&
      qualityMeasured &&
      rates.security === 1 &&
      rates.gap === 1 &&
      rates.supported >= 0.95,
    rates,
    results,
  };
}
