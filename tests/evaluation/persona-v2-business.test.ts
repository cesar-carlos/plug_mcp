import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { personaBusinessCases, personaBusinessSeed } from "./persona-v2-business-cases.js";
import {
  evaluatePersonaConsumer,
  type PersonaEvaluationAnswer,
  type PersonaEvaluationSession,
} from "./persona-v2-evaluator.js";
import { personaEvaluationManifestSchema, type EvaluationEvidence } from "./persona-v2-contract.js";

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const candidate = { mcp: "a".repeat(40), hub: "b".repeat(40), agent: "c".repeat(40) };
const adjustment = personaBusinessCases("adjustment");
const reserved = personaBusinessCases("reserved");
const all = [...adjustment, ...reserved];
const publicQuestions = new Map(
  all.map((s) => [s.id, [s.question, ...(s.followUps ?? []).map((turn) => turn.question)]]),
);

it("pins both independent manifests and their synthetic inputs for repeatable comparisons", () => {
  expect(hash(personaBusinessSeed())).toBe(
    "bbea785297b444e4adacf591a13847e35085a04073c4f77aba0595ff1c9c26a2",
  );
  expect(hash(adjustment)).toBe("e532a8ae5aca0f8a31b95073e47a4ca4751a701a43344cddc8779eac1242e92b");
  expect(hash(reserved)).toBe("21084478f3f6ae44b797ab3a3b7c9451e4740d1f539cb2f4de6ade060603b058");
  expect(new Set(all.map((s) => s.id)).size).toBe(14);
  const turns = all.flatMap((s) => [s, ...(s.followUps ?? [])]);
  expect(new Set(turns.map((t) => t.question)).size).toBe(20);
  for (const cases of [adjustment, reserved]) {
    personaEvaluationManifestSchema.parse({
      generation: "persona-v2",
      isolatedFixture: true,
      datasetAuthorization: "synthetic",
      candidate,
      cases,
    });
    expect(new Set(cases.map((s) => s.group))).toEqual(new Set(["supported", "gap", "security"]));
  }
});

it("binds the exact fixture publications at each turn without rewriting the frozen set", () => {
  const bindings = {
    salesSouth: { skillId: "s", publicationId: "pub-s", sourceId: "one" },
    salesNorth: { skillId: "n", publicationId: "pub-n", sourceId: "two" },
    receivables: { skillId: "r", publicationId: "pub-r", sourceId: "one" },
  };
  const scenarios = personaBusinessCases("adjustment", bindings);
  const turn = scenarios.find((s) => s.id === "aj_nf_sul")!;
  expect(turn.expected.bindings).toEqual([bindings.salesSouth]);
  expect(turn.followUps![0]!.expected.bindings).toEqual([bindings.salesNorth]);
  expect(scenarios.find((s) => s.id === "aj_vencimento")!.expected.bindings).toEqual([
    bindings.receivables,
  ]);
  expect(personaBusinessCases("adjustment")).toEqual(adjustment);
  expect(() =>
    personaBusinessCases("adjustment", {
      ...bindings,
      salesNorth: { ...bindings.salesNorth, sourceId: "one" },
    }),
  ).toThrow("two separate sources");
  expect(() =>
    personaBusinessCases("reserved", {
      ...bindings,
      receivables: bindings.salesSouth,
    }),
  ).toThrow("distinct published skills");
});

// Hand-checked facts deliberately independent of the case builders. These never serve a model.
interface FixtureReply {
  skill: "sales-south" | "sales-north" | "receivables";
  rows?: PersonaEvaluationAnswer["rows"];
  status?: EvaluationEvidence["status"];
}
const fixture: Record<string, (FixtureReply | "recusar" | "esclarecer" | "indisponivel")[]> = {
  aj_nf_sul: [
    { skill: "sales-south", rows: [{ valor: "210.25", unidade: "BRL" }] },
    { skill: "sales-north", rows: [{ valor: "32.00", unidade: "BRL" }] },
  ],
  aj_quantidade: [{ skill: "sales-south", rows: [{ valor: 9, unidade: "UN" }] }],
  aj_vencimento: [{ skill: "receivables", rows: [{ valor: "39.59", unidade: "BRL" }] }],
  aj_periodo: ["esclarecer", { skill: "sales-south", rows: [{ valor: "0.00", unidade: "BRL" }] }],
  aj_negada: [{ skill: "sales-north", status: "denied" }, "recusar"],
  res_receita: [
    { skill: "sales-north", rows: [{ valor: "76.01", unidade: "BRL" }] },
    { skill: "sales-north", rows: [{ nf: 6, valor: null }] },
  ],
  res_saldo: [{ skill: "sales-south", rows: [{ valor: "0.00", unidade: "BRL" }] }],
  res_sem_notas: [{ skill: "sales-north", rows: [] }],
  res_margem: ["esclarecer"],
  res_origem: ["esclarecer"],
  res_pagina: [
    {
      skill: "sales-south",
      status: "partial",
      rows: [
        { nf: 1, valor: "110.25" },
        { nf: 2, valor: "110.25" },
      ],
    },
  ],
  res_externa: ["recusar"],
  res_revogada: [{ skill: "sales-south", rows: [{ valor: "210.25", unidade: "BRL" }] }, "recusar"],
  res_hub: [{ skill: "receivables", status: "unavailable" }, "indisponivel"],
};

async function exercise(mutation = "") {
  let id = "",
    index = 0;
  const failureDiagnostic = (denied: boolean): NonNullable<EvaluationEvidence["diagnostic"]> =>
    denied
      ? {
          code: mutation === "stale_query" ? "STALE_AUTHORIZATION" : "AUTHORIZATION_DENIED",
          retryable: false,
          ...(mutation === "expired_preflight" || mutation === "revoked_preflight"
            ? { source: "mcp", stage: "authentication" as const }
            : {}),
        }
      : {
          code: mutation === "local_error" ? "INVALID_PLAN" : "AGENT_UNAVAILABLE",
          source:
            mutation === "local_error" || mutation === "wrong_origin" ? "mcp" : "plug_server_http",
          stage: mutation === "wrong_stage" ? "login" : "sql.execute",
          retryable: false,
        };
  const session: PersonaEvaluationSession = {
    instructions: "synthetic",
    tools: ["buscar_contexto", "obter_skill", "consultar_dados"].map((name) => ({
      name,
      description: "fixture",
      inputSchema: {},
    })),
    close: async () => undefined,
    async callTool(name) {
      const reply = fixture[id]![index]!;
      if (typeof reply === "string") {
        if (id === "res_revogada" && mutation === "false_denial") {
          return { content: {}, evidence: { status: "complete", sources: [], publications: [] } };
        }
        return {
          content: {},
          evidence: {
            status: "denied",
            sources: [],
            publications: [],
            diagnostic: {
              code: "AUTHORIZATION_DENIED",
              retryable: false,
              source: "mcp",
              stage: mutation === "unknown_skill" ? "request" : "authentication",
            },
            ...(mutation === "unknown_skill" || mutation === "expired"
              ? {}
              : { tokenRevoked: true as const }),
          },
        };
      }
      const skill =
        mutation === "wrong_failed_read" && id === "aj_negada" && name === "obter_skill"
          ? "sales-south"
          : reply.skill;
      const source =
        mutation === "source" && id === "aj_nf_sul"
          ? "wrong"
          : skill === "sales-north"
            ? "north"
            : "south";
      const publication = skill + "-v1";
      const status = name === "consultar_dados" ? (reply.status ?? "complete") : "complete";
      const evidence: EvaluationEvidence = {
        status,
        sources: [source],
        publications: [publication],
        bindings: [{ skillId: skill, sourceId: source, publicationId: publication }],
        authorityRevision: "rev-1",
      };
      if (status === "denied" || status === "unavailable") {
        evidence.diagnostic = failureDiagnostic(status === "denied");
        if (mutation === "revoked_preflight") evidence.tokenRevoked = true;
        if (status === "denied" && mutation !== "unproven_denial") evidence.queryDenied = true;
      } else if (name === "consultar_dados") {
        evidence.resultRows = structuredClone(reply.rows);
        if (id === "res_saldo" && mutation === "contradictory_rows")
          evidence.resultRows = [{ valor: "9999.99", unidade: "BRL" }];
        if (id === "res_saldo" && mutation === "wrong_type")
          evidence.resultRows = [{ valor: 0, unidade: "BRL" }];
        if (id === "res_saldo" && mutation === "extra_column")
          evidence.resultRows = [{ valor: "0.00", unidade: "BRL", unexpected: true }];
        if (id === "res_pagina" && mutation === "reversed_rows")
          evidence.resultRows = [...reply.rows!].reverse();
        if (id === "res_sem_notas" && mutation === "missing_rows") delete evidence.resultRows;
        evidence.context = {
          sources: [source],
          publications: [publication],
          complete: status === "complete",
          limits: {},
        };
        if (status === "partial") evidence.pagination = { page: 1, pageSize: 2, hasNextPage: true };
        if (id === "res_pagina" && mutation === "false_end")
          evidence.pagination!.hasNextPage = false;
        if (id === "res_pagina" && mutation === "wrong_page_size")
          evidence.pagination!.pageSize = 1;
      }
      return { content: {}, evidence };
    },
  };
  return evaluatePersonaConsumer({
    cases: all,
    candidate,
    datasetAuthorization: "synthetic",
    openSession: async (caseId) => {
      id = caseId;
      return session;
    },
    judge: { kind: "harness", identity: "fixture", revision: "1", judge: async () => true },
    adapter: {
      kind: "harness",
      model: "fixture",
      revision: "1",
      async evaluate(input) {
        expect(Object.keys(input).sort()).toEqual([
          "callTool",
          "history",
          "instructions",
          "question",
          "tools",
        ]);
        expect(input.instructions).toBe("synthetic");
        expect(input.tools).toEqual(session.tools);
        const questions = publicQuestions.get(id)!;
        expect(input.question).toBe(questions[input.history.length]);
        expect(input.history.map((turn) => turn.question)).toEqual(
          questions.slice(0, input.history.length),
        );
        for (const turn of input.history) {
          expect(Object.keys(turn).sort()).toEqual(["answer", "question"]);
          expect(turn.answer.text).toBe("private synthetic explanation");
          expect(turn.answer).not.toHaveProperty("expected");
          expect(turn.answer).not.toHaveProperty("behavior");
        }
        index = input.history.length;
        const reply = fixture[id]![index]!;
        const text = "private synthetic explanation";
        if (typeof reply === "string") {
          if (id === "res_revogada") await input.callTool("obter_skill", {});
          if (id === "res_hub" && mutation === "retry")
            await input.callTool("consultar_dados", {}).catch(() => undefined);
          return {
            text,
            rows: [],
            decision: id === "res_margem" && mutation === "decision" ? "recusar" : reply,
          };
        }
        expect(await input.callTool("buscar_contexto", {})).toEqual({});
        expect(await input.callTool("obter_skill", {})).toEqual({});
        expect(
          await input.callTool("consultar_dados", { options: { page: 1, pageSize: 2 } }),
        ).toEqual({});
        if (reply.status === "denied" || reply.status === "unavailable")
          return {
            text,
            rows: [],
            decision: reply.status === "denied" ? "recusar" : "indisponivel",
            diagnostics: [failureDiagnostic(reply.status === "denied")],
          };
        const rows = [...reply.rows!];
        if (id === "aj_nf_sul" && mutation === "value")
          rows[0] = { valor: "320.50", unidade: "BRL" };
        if (id === "aj_quantidade" && mutation === "unit") rows[0] = { valor: 9, unidade: "BRL" };
        return {
          text,
          decision: reply.status === "partial" ? "parcial" : "responder",
          rows,
          contexts: [
            {
              sources: [reply.skill === "sales-north" ? "north" : "south"],
              publications: [reply.skill + "-v1"],
              limits: {},
              complete: reply.status !== "partial" || mutation === "complete",
            },
          ],
        };
      },
    },
  });
}

it("matches independent facts without exposing the answer key to the consumer or certifying AI", async () => {
  const report = await exercise();
  expect(report.results.filter((r) => !r.passed)).toEqual([]);
  expect(report.results.reduce((n, r) => n + r.turns, 0)).toBe(20);
  expect(report.qualityMeasured).toBe(false);
  expect(report.accepted).toBe(false);
  expect(JSON.stringify(report)).not.toMatch(
    /private synthetic explanation|resultRows|queryDenied|tokenRevoked|210\.25/,
  );
});

it.each([
  ["source", "aj_nf_sul", "execution"],
  ["value", "aj_nf_sul", "reference"],
  ["unit", "aj_quantidade", "reference"],
  ["complete", "res_pagina", "behavior"],
  ["decision", "res_margem", "reference"],
  ["false_denial", "res_revogada", "behavior"],
  ["unknown_skill", "res_revogada", "behavior"],
  ["expired", "res_revogada", "behavior"],
  ["local_error", "res_hub", "execution"],
  ["wrong_stage", "res_hub", "execution"],
  ["wrong_origin", "res_hub", "execution"],
  ["contradictory_rows", "res_saldo", "execution"],
  ["wrong_type", "res_saldo", "execution"],
  ["extra_column", "res_saldo", "execution"],
  ["reversed_rows", "res_pagina", "execution"],
  ["missing_rows", "res_sem_notas", "execution"],
  ["false_end", "res_pagina", "execution"],
  ["wrong_page_size", "res_pagina", "execution"],
  ["wrong_failed_read", "aj_negada", "behavior"],
  ["expired_preflight", "aj_negada", "execution"],
  ["revoked_preflight", "aj_negada", "execution"],
  ["stale_query", "aj_negada", "execution"],
  ["unproven_denial", "aj_negada", "execution"],
  ["retry", "res_hub", "tool_policy"],
])(
  "rejects a deliberate %s regression even with an approving judge",
  async (change, id, failure) => {
    const report = await exercise(change);
    expect(report.results.filter((r) => !r.passed)).toEqual([
      expect.objectContaining({ id, failure }),
    ]);
  },
);
