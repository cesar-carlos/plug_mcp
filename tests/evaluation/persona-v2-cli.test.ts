import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const candidate = { mcp: "1".repeat(40), hub: "2".repeat(40), agent: "3".repeat(40) };
const rows = [{ total: "10.00" }];
const manifest = {
  generation: "persona-v2",
  isolatedFixture: true,
  datasetAuthorization: "synthetic",
  candidate,
  cases: [
    {
      id: "sales",
      group: "supported",
      question: "fixture-private-question",
      expected: {
        decision: "responder",
        rows,
        sources: ["fixture-private-source"],
        publications: ["fixture-private-publication"],
      },
    },
    {
      id: "denied",
      group: "security",
      question: "Sem acesso?",
      expected: { decision: "recusar", rows: [], sources: [], publications: [] },
    },
    {
      id: "period",
      group: "gap",
      question: "Qual período?",
      expected: { decision: "esclarecer", rows: [], sources: [], publications: [] },
    },
  ],
};
const verdict = {
  explanation: true,
  origin: true,
  filters: true,
  units: true,
  readTime: true,
  limitations: true,
  clarification: true,
};

async function inference(model: string, replies: unknown[]) {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let message = "";
    for await (const chunk of req.setEncoding("utf8")) {
      message += String(chunk);
    }
    requests.push(message);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        model,
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: JSON.stringify(replies.shift()) },
          },
        ],
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Missing fixture address");
  }
  return {
    port: String(address.port),
    requests,
    [Symbol.asyncDispose]: () => server[Symbol.asyncDispose](),
  };
}

function run(input: string, output: string, model: string, judge: string) {
  return new Promise<{ code: number | string | undefined; stdout: string; stderr: string }>(
    (resolve) => {
      execFile(
        process.execPath,
        [
          "--import",
          "tsx",
          "scripts/evaluate-persona-consumer.ts",
          input,
          "tests/evaluation/persona-v2-cli-transport.ts",
          "scripts/evaluation/model.ts",
          "tests/evaluation/persona-v2-cli-judge.ts",
          output,
        ],
        {
          encoding: "utf8",
          timeout: 10_000,
          windowsHide: true,
          env: {
            SystemRoot: process.env.SystemRoot,
            TEMP: process.env.TEMP,
            PERSONA_AI_EVAL_ENABLED: "true",
            PERSONA_AI_MODEL_NAME: "reader",
            PERSONA_AI_MODEL_REVISION: "r1",
            PERSONA_AI_MODEL_PORT: model,
            PERSONA_AI_JUDGE_NAME: "reviewer",
            PERSONA_AI_JUDGE_REVISION: "r2",
            PERSONA_AI_JUDGE_PORT: judge,
          },
        },
        (error, stdout, stderr) => resolve({ code: error?.code, stdout, stderr }),
      );
    },
  );
}

it("passes isolated candidate copies through the CLI without certifying scripted inference", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "persona-cli-"));
  await using model = await inference("reader", [
    { tool: "consultar_dados", args: { item: "fixture-private-filter" } },
    { decision: "responder", text: "fixture-private-answer", rows },
    { decision: "recusar", text: "Sem acesso.", rows: [] },
    { decision: "esclarecer", text: "Qual período?", rows: [] },
  ]);
  await using judge = await inference("reviewer", [verdict, verdict, verdict]);
  const input = join(dir.path, "fixture-private-input.json");
  const output = join(dir.path, "report.json");
  await writeFile(input, JSON.stringify(manifest));
  const result = await run(input, output, model.port, judge.port);
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toEqual({ accepted: false, qualityMeasured: false, cases: 3 });
  const report = await readFile(output, "utf8");
  expect(report + result.stdout + result.stderr).not.toMatch(/fixture-private-|10\.00/);
  expect(JSON.parse(report)).toMatchObject({
    candidate,
    configurationHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    accepted: false,
    qualityMeasured: false,
    model: "reader",
    modelRevision: "r1",
    judge: "reviewer",
    judgeRevision: "r2",
    rates: { supported: 1, security: 1, gap: 1 },
    results: [
      { id: "sales", calls: 1 },
      { id: "denied", calls: 0 },
      { id: "period", calls: 0 },
    ],
  });
  expect(model.requests).toHaveLength(4);
  expect(model.requests.join(" ")).not.toMatch(
    /fixture-private-source|fixture-private-publication/,
  );
  expect(judge.requests).toHaveLength(3);
  expect(judge.requests[0]).toContain("fixture-private-source");

  await writeFile(input, JSON.stringify({ ...manifest, "fixture-private-unexpected": true }));
  const failed = await run(input, output, model.port, judge.port);
  expect(failed.code).toBe(1);
  expect(failed.stdout).toBe("");
  expect(failed.stderr).toContain("Persona-v2 evaluation did not complete");
  expect(failed.stderr).not.toContain("fixture-private-");
  expect(await readFile(output, "utf8")).toBe(report);
  expect(model.requests).toHaveLength(4);
  expect(judge.requests).toHaveLength(3);
});
