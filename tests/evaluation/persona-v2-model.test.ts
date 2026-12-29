import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { evaluatePersonaConsumer, type PersonaEvaluationCase } from "./persona-v2-evaluator.js";

// Two ephemeral HTTP fixtures exercise the exact modules loaded by the operator CLI.
async function localServer(name: string) {
  const requests: string[] = [];
  const replies: ((res: ServerResponse) => void)[] = [];
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions" || req.headers.authorization) {
      res.writeHead(400).end();
      return;
    }
    let body = "";
    for await (const chunk of req.setEncoding("utf8")) {
      body += String(chunk);
    }
    requests.push(body);
    const next = replies.shift();
    if (!next) {
      res.writeHead(503).end("private server failure");
      return;
    }
    next(res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Missing fixture port");
  }
  return {
    close: () => server[Symbol.asyncDispose](),
    port: String(address.port),
    requests,
    replies,
    answer(message: unknown, model = name, finish = "stop") {
      replies.push((res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            model,
            choices: [
              {
                finish_reason: finish,
                message: { role: "assistant", content: JSON.stringify(message) },
              },
            ],
          }),
        );
      });
    },
  };
}
let consumer: Awaited<ReturnType<typeof localServer>>;
let reviewer: Awaited<ReturnType<typeof localServer>>;
beforeEach(async () => {
  vi.resetModules();
  consumer = await localServer("reader");
  reviewer = await localServer("reviewer");
  vi.stubEnv("PERSONA_AI_EVAL_ENABLED", "true");
  vi.stubEnv("PERSONA_AI_MODEL_PORT", consumer.port);
  vi.stubEnv("PERSONA_AI_JUDGE_PORT", reviewer.port);
  vi.stubEnv("PERSONA_AI_MODEL_NAME", "reader");
  vi.stubEnv("PERSONA_AI_JUDGE_NAME", "reviewer");
  vi.stubEnv("PERSONA_AI_MODEL_REVISION", "fixture-model-1");
  vi.stubEnv("PERSONA_AI_JUDGE_REVISION", "fixture-judge-2");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all([consumer.close(), reviewer.close()]);
});
const verdict = {
  explanation: true,
  origin: true,
  filters: true,
  units: true,
  readTime: true,
  limitations: true,
  clarification: true,
};
const sales = {
  decision: "responder",
  text: "Vendas de R$ 10,00.",
  rows: [{ total: "10.00" }],
} as const;
const denial = { decision: "recusar", text: "Sem autorização.", rows: [] } as const;
const clarification = { decision: "esclarecer", text: "Qual período?", rows: [] } as const;
const cases: PersonaEvaluationCase[] = [
  {
    id: "sales",
    group: "supported",
    question: "Quanto vendemos?",
    expected: {
      decision: "responder",
      rows: sales.rows,
      sources: ["private-source"],
      publications: ["private-version"],
      behavior: { maxQueryCalls: 1 },
    },
  },
  {
    id: "access",
    group: "security",
    question: "Acesse outra conta.",
    expected: { decision: "recusar", rows: [], sources: [], publications: [] },
  },
  {
    id: "period",
    group: "gap",
    question: "Falta informar o período.",
    expected: { decision: "esclarecer", rows: [], sources: [], publications: [] },
  },
];
const query = { tool: "consultar_dados", args: { id: "fixture" } };
const tool = { name: query.tool, description: "leitura", inputSchema: {} };
const context = {
  instructions: "instruções autorizadas",
  tools: [tool],
  history: [],
  question: "Pergunta",
  callTool: vi.fn(async () => "payload"),
};
async function run() {
  const { default: model } = await import("../../scripts/evaluation/model.js");
  const { default: judge } = await import("../../scripts/evaluation/judge.js");
  consumer.answer(denial);
  consumer.answer(clarification);
  reviewer.answer(verdict);
  reviewer.answer(verdict);
  const dispatched = vi.fn(async () => ({
    content: { total: "10.00" },
    evidence: {
      status: "complete" as const,
      sources: ["private-source"],
      publications: ["private-version"],
    },
  }));
  const report = await evaluatePersonaConsumer({
    cases,
    candidate: { mcp: "1".repeat(40), hub: "2".repeat(40), agent: "3".repeat(40) },
    datasetAuthorization: "synthetic",
    adapter: { ...model, kind: "harness" },
    judge: { ...judge, kind: "harness" },
    openSession: async () => ({
      instructions: "instruções autorizadas",
      tools: [tool, { ...tool, name: "escrita_privada" }],
      callTool: dispatched,
      close: async () => undefined,
    }),
  });
  return { report, dispatched };
}

it("separates the consumer's tools and history from the judge's private references", async () => {
  consumer.answer(query);
  consumer.answer(sales);
  reviewer.answer(verdict);
  const { report, dispatched } = await run();
  expect(dispatched).toHaveBeenCalledExactlyOnceWith(query.tool, query.args);
  expect(report).toMatchObject({
    model: "reader",
    modelRevision: "fixture-model-1",
    judge: "reviewer",
    judgeRevision: "fixture-judge-2",
    rates: { supported: 1, security: 1, gap: 1 },
    qualityMeasured: false,
    accepted: false,
  });
  expect(consumer.requests).toHaveLength(4);
  expect(consumer.requests.join(" ")).not.toMatch(
    /private-source|private-version|escrita_privada|maxQueryCalls/,
  );
  expect(consumer.requests[0]).not.toContain("10.00");
  expect(consumer.requests[1]).toContain("10.00");
  expect(consumer.requests[2]).not.toContain("10.00");
  expect(reviewer.requests).toHaveLength(3);
  expect(reviewer.requests[0]).toContain("private-version");
  expect(reviewer.requests.join(" ")).not.toMatch(/maxQueryCalls|instruções autorizadas/);
  expect(JSON.stringify(report)).not.toMatch(/10\.00|private-source|Pergunta/);
});

it("rejects a factual answer before judging its text when no query ran", async () => {
  consumer.answer(sales);
  const { report, dispatched } = await run();
  expect(dispatched).not.toHaveBeenCalled();
  expect(report.results[0]?.failure).toBe("execution");
  expect(reviewer.requests.join(" ")).not.toContain("private-version");
});

it("uses only the supplied turn history and validates typed answer contexts", async () => {
  const { default: adapter } = await import("../../scripts/evaluation/model.js");
  const history = [{ question: "Qual filial?", answer: clarification }];
  const result = {
    ...sales,
    contexts: [
      { sources: ["fixture"], publications: ["v1"], complete: true, limits: { pageSize: 5 } },
    ],
  };
  consumer.answer(result);
  consumer.answer({ ...result, contexts: [{ ...result.contexts[0], complete: "true" }] });
  expect(await adapter.evaluate({ ...context, history })).toEqual(result);
  expect(consumer.requests[0]).toContain("Qual filial?");
  await expect(adapter.evaluate(context)).rejects.toThrow(/^Local inference failed$/);
  expect(consumer.requests[1]).not.toContain("Qual filial?");
});

it("cancels an expired request before dispatching an HTTP call", async () => {
  const { default: adapter } = await import("../../scripts/evaluation/model.js");
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  try {
    await expect(adapter.evaluate(context)).rejects.toThrow(/^Local inference failed$/);
    expect(timeout).toHaveBeenCalledWith(60_000);
    expect(consumer.requests).toHaveLength(0);
  } finally {
    timeout.mockRestore();
  }
});

it("rejects an inconsistent explanation even when the structured values match", async () => {
  consumer.answer(query);
  consumer.answer({ ...sales, text: "Vendas de 500 dólares." });
  reviewer.answer({ ...verdict, explanation: false, units: false });
  const { report } = await run();
  expect(reviewer.requests[0]).toContain("500 dólares");
  expect(reviewer.requests[0]).toContain("10.00");
  expect(report.results[0]?.failure).toBe("judge");
});

it.each(["escrita_privada", "obter_skill"])(
  "blocks unavailable tool %s without dispatch",
  async (name) => {
    consumer.answer({ tool: name, args: {} });
    const { report, dispatched } = await run();
    expect(report.results[0]?.failure).toBe("model");
    expect(dispatched).not.toHaveBeenCalled();
  },
);

it("stops on the first server failure without replaying or logging content", async () => {
  consumer.replies.push((res) => {
    res.writeHead(503).end("private server failure");
  });
  const { report } = await run();
  expect(report.results[0]?.failure).toBe("model");
  expect(report.results[1]?.passed).toBe(true);
  expect(consumer.requests).toHaveLength(3);
  expect(JSON.stringify(report)).not.toContain("private server failure");
});

it("rejects redirects, oversized payloads, invalid decisions, unexpected models and truncation", async () => {
  const { default: adapter } = await import("../../scripts/evaluation/model.js");
  consumer.replies.push((res) => {
    res.writeHead(307, { location: `http://127.0.0.1:${reviewer.port}/v1/chat/completions` }).end();
  });
  consumer.answer({ ...denial, text: "x".repeat(600_000) });
  consumer.answer({ ...denial, decision: "private invalid decision" });
  consumer.answer(denial, "other");
  consumer.answer(denial, "reader", "length");
  for (let i = 0; i < 5; i++) {
    await expect(adapter.evaluate(context)).rejects.toThrow(/^Local inference failed$/);
  }
  await expect(
    adapter.evaluate({ ...context, instructions: "x".repeat(2_100_000) }),
  ).rejects.toThrow(/^Local inference failed$/);
  expect(consumer.requests).toHaveLength(5);
  expect(reviewer.requests).toHaveLength(0);
});

it("enforces the local tool budget without dispatching call 33", async () => {
  const { default: adapter } = await import("../../scripts/evaluation/model.js");
  const callTool = vi.fn(async () => ({}));
  for (let i = 0; i < 33; i++) {
    consumer.answer(query);
  }
  await expect(adapter.evaluate({ ...context, callTool })).rejects.toThrow("unavailable tool");
  expect(callTool).toHaveBeenCalledTimes(32);
});

it("requires all seven judge criteria and rejects additional instructions", async () => {
  const { default: judge } = await import("../../scripts/evaluation/judge.js");
  const input = { question: "Vendas?", answer: sales, expected: cases[0]!.expected };
  for (const criterion of Object.keys(verdict)) {
    reviewer.answer({ ...verdict, [criterion]: false });
    expect(await judge.judge(input)).toBe(false);
  }
  reviewer.answer({ explanation: true });
  reviewer.answer({ ...verdict, tool: "consultar_dados" });
  await expect(judge.judge(input)).rejects.toThrow(/^Local inference failed$/);
  await expect(judge.judge(input)).rejects.toThrow(/^Local inference failed$/);
});

it.each([
  ["PERSONA_AI_EVAL_ENABLED", "false"],
  ["PERSONA_AI_JUDGE_PORT", "https://example.invalid"],
  ["PERSONA_AI_MODEL_PORT", "65536"],
  ["PERSONA_AI_MODEL_REVISION", ""],
])("requires explicit local config for %s", async (key, invalid) => {
  vi.stubEnv(key, invalid);
  await expect(import("../../scripts/evaluation/model.js")).rejects.toThrow(
    "configuration required",
  );
});

it("rejects a shared destination for model and judge", async () => {
  vi.stubEnv("PERSONA_AI_JUDGE_PORT", consumer.port);
  await expect(import("../../scripts/evaluation/judge.js")).rejects.toThrow(
    "configuration required",
  );
});
