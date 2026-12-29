import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { PassThrough, Readable } from "node:stream";
import express from "express";
import { afterEach, expect, it, vi } from "vitest";
import type { PersonaConsumerCatalog } from "../../src/application/persona-v2/consumer-catalog.js";
import type { PersonaSourceQueries } from "../../src/application/persona-v2/source-query.js";
import { PersonaV2Error } from "../../src/domain/persona-v2/model.js";
import { createPersonaV2McpHandler } from "../../src/infrastructure/mcp/persona-v2-http.js";
import { controllerTransport, openFixtureSession } from "../../scripts/evaluation/transport.js";
import { fixtureRpc } from "../../scripts/evaluation/transport-rpc.js";
import { serveFixtureController } from "../../scripts/evaluation/controller.js";

const candidate = { mcp: "1".repeat(40), hub: "2".repeat(40), agent: "3".repeat(40) };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const close of cleanups.splice(0)) await close();
});

async function fixture() {
  vi.stubEnv("GIT_SHA", candidate.mcp);
  const app = express();
  app.use(express.json());
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(async () => {
    await server[Symbol.asyncDispose]();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture unavailable");
  const sourceId = randomUUID(),
    skillId = randomUUID(),
    publicationId = randomUUID(),
    personaId = randomUUID(),
    tokenId = randomUUID();
  const runId = "se7e_persona_123456789abc_test";
  const identityHash = "f".repeat(64);
  const source = { id: sourceId, environment: "test", dialect: "postgres" };
  const skill = { id: skillId, publicationId, sourceId, hash: "e".repeat(64) };
  const input = {
    runId,
    port: address.port,
    expiresAt: new Date(Date.now() + 90000).toISOString(),
    observed: candidate,
    tokenId,
    tokenVersion: 1,
    bearer: randomUUID(),
    personaId,
    permissions: {
      sourceIds: [sourceId],
      skills: [
        { skillId, capabilities: ["select"], effects: ["select"], requireHumanApproval: false },
      ],
      administrative: [],
      externalOperationIds: [],
    },
    sources: [{ ...source, database: runId, identityHash, inspectedIdentityHash: identityHash }],
    publications: [skill],
  };
  const limits = { maxRows: 10, maxBytes: 16384, pageSize: 2, timeoutMs: 5000 };
  const liveSources = [source];
  const liveSkills = [skill];
  const auth = {
    personaId,
    token: { id: tokenId, version: 1, state: "vigente" },
    skills: [
      {
        kind: "consulta",
        state: "permitido",
        sourceIds: [sourceId],
        skillId,
        publicationId,
        revision: 1,
        capabilities: ["select"],
        requireHumanApproval: false,
        limits: { ...limits },
      },
    ],
  };
  const calls: string[] = [];
  let revoked = false;
  const catalog = {
    authenticate: async (bearer: string) => {
      if (revoked)
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "private revoked token", {
          authorizationReason: "token_revoked",
        });
      if (bearer !== input.bearer) throw new Error("denied");
      return { personaId: auth.personaId, tokenId: auth.token.id };
    },
    diagnose: async () => auth,
    sources: async () => liveSources,
    list: async () =>
      liveSkills.map((item, index) => ({
        ...item,
        kind: "consulta",
        slug: index ? "other" : "sales",
      })),
    search: async () => {
      calls.push("search");
      return { matches: [{ ...skill, slug: "sales" }] };
    },
    read: async () => {
      calls.push("read");
      return skill;
    },
  };
  const readAt = "2026-12-20T15:00:00.000Z";
  const proof = {
    fonteId: sourceId,
    columns: ["total"],
    rows: [{ total: "10.00" }],
    limits,
    completeness: { complete: true, truncated: false },
    provenance: {
      sourceId,
      dialect: "postgres",
      readAt,
      publications: [{ id: publicationId, hash: skill.hash }],
    },
  };
  const queries = {
    capabilities: () => ({ localQuery: { fieldUses: {} } }),
    run: vi.fn(async (_who: unknown, _input: unknown, validation: boolean): Promise<unknown> => {
      calls.push(validation ? "validate" : "select");
      return validation ? { valid: true, semanticApproval: false } : proof;
    }),
  };
  app.post(
    "/mcp",
    createPersonaV2McpHandler(
      catalog as unknown as PersonaConsumerCatalog,
      `http://127.0.0.1:${address.port}`,
      queries as unknown as PersonaSourceQueries,
    ),
  );
  const open = async () => {
    const session = await openFixtureSession(input, input.observed);
    cleanups.unshift(() => session.close());
    return session;
  };
  return {
    open,
    revoke: () => {
      revoked = true;
    },
    rotate: () => {
      input.tokenId = auth.token.id = randomUUID();
      input.bearer = randomUUID();
      revoked = false;
    },
    input,
    calls,
    auth,
    liveSources,
    liveSkills,
    queries,
    skill,
    proof,
    source,
    binding: { skillId, sourceId, publicationId },
    context: { sources: [sourceId], publications: [publicationId], limits, readAt, complete: true },
  };
}

it("compares canonical bindings despite different credentials, ports, times, run names, order and MCP revisions", async () => {
  const first = await fixture();
  const second = await fixture();
  const another = await fixture();
  first.input.permissions.sourceIds.push(another.source.id);
  first.input.permissions.skills.push(another.input.permissions.skills[0]!);
  first.input.permissions.skills[0]!.capabilities.push("read");
  first.auth.skills[0]!.capabilities.push("read");
  first.auth.skills.push(another.auth.skills[0]!);
  first.liveSkills.push(another.skill);
  first.input.publications.push(another.skill);
  first.liveSources.push(another.source);
  first.input.sources.push({
    ...another.input.sources[0]!,
    identityHash: "a".repeat(64),
    inspectedIdentityHash: "a".repeat(64),
  });
  const baseline = await first.open();
  expect(baseline.fixtureHash).toMatch(/^[a-f0-9]{64}$/);
  expect(baseline.fixturePersonaHash).toBe(
    createHash("sha256")
      .update("persona-v2:" + first.input.personaId)
      .digest("hex"),
  );
  const runId = "se7e_persona_987654321abc_test";
  const mcp = "9".repeat(40);
  vi.stubEnv("GIT_SHA", mcp);
  Object.assign(second.input, {
    runId,
    expiresAt: new Date(Date.now() + 110000).toISOString(),
    observed: { ...candidate, mcp },
    personaId: first.input.personaId,
    sources: first.input.sources.map((s) => ({ ...s, database: runId })).reverse(),
    permissions: structuredClone(first.input.permissions),
    publications: [...first.input.publications].reverse(),
  });
  second.input.permissions.sourceIds.reverse();
  second.input.permissions.skills[0]!.capabilities.reverse();
  second.input.permissions.skills.reverse();
  second.auth.personaId = first.auth.personaId;
  second.auth.skills = structuredClone(first.auth.skills).reverse();
  second.auth.skills[1]!.capabilities.reverse();
  second.liveSkills.splice(0, 1, ...second.input.publications);
  second.liveSources.splice(0, 1, ...[...first.liveSources].reverse());
  const compared = await second.open();
  expect(compared.fixtureHash).toBe(baseline.fixtureHash);
  expect(compared.fixturePersonaHash).toBe(baseline.fixturePersonaHash);
  expect(compared.fixtureHash).not.toBe(compared.fixturePersonaHash);
  expect(JSON.stringify(compared)).not.toContain(second.input.bearer);
  second.input.sources[0]!.identityHash = "b".repeat(64);
  second.input.sources[0]!.inspectedIdentityHash = "b".repeat(64);
  expect((await second.open()).fixtureHash).not.toBe(baseline.fixtureHash);
});

it("changes the comparison for every observed publication, source, permission and persona binding", async () => {
  const f = await fixture();
  const seen = new Set<string>();
  const record = async () => {
    const session = await f.open();
    expect(seen.has(session.fixtureHash)).toBe(false);
    seen.add(session.fixtureHash);
    await session.close();
    return session.fixturePersonaHash;
  };
  const first = await record();
  f.auth.skills[0]!.revision++;
  await record();
  f.skill.hash = "c".repeat(64);
  await record();
  f.skill.publicationId = f.auth.skills[0]!.publicationId = randomUUID();
  await record();
  f.auth.skills[0]!.limits.maxRows--;
  await record();
  f.input.permissions.skills[0]!.requireHumanApproval =
    f.auth.skills[0]!.requireHumanApproval = true;
  await record();
  f.input.permissions.skills[0]!.capabilities.push("read");
  await record();
  f.auth.skills[0]!.capabilities.push("read");
  await record();
  f.input.tokenVersion = ++f.auth.token.version;
  await record();
  f.source.dialect = f.input.sources[0]!.dialect = "mssql";
  await record();
  f.skill.id = f.auth.skills[0]!.skillId = f.input.permissions.skills[0]!.skillId = randomUUID();
  await record();
  const sourceId = randomUUID();
  f.input.sources[0]!.id = f.source.id = f.skill.sourceId = sourceId;
  f.auth.skills[0]!.sourceIds = f.input.permissions.sourceIds = [sourceId];
  expect(await record()).toBe(first);
  f.auth.personaId = f.input.personaId = randomUUID();
  expect(await record()).not.toBe(first);
});

it("requires complete local diagnostics and checks them against the controller permission ceiling", async () => {
  const f = await fixture();
  const original = f.auth.skills[0]!;
  for (const field of ["revision", "capabilities", "requireHumanApproval", "limits"]) {
    f.auth.skills[0] = { ...original, [field]: undefined };
    await expect(f.open()).rejects.toThrow("Fixture session unavailable");
  }
  f.auth.skills[0] = { ...original, capabilities: ["ungranted"] };
  await expect(f.open()).rejects.toThrow("Fixture session unavailable");
  f.auth.skills[0] = { ...original, requireHumanApproval: true };
  await expect(f.open()).rejects.toThrow("Fixture session unavailable");
  f.auth.skills[0] = original;
  for (const permissions of [
    { ...f.input.permissions, queryLimits: { maxRows: 2 } },
    {
      ...f.input.permissions,
      skills: [{ ...f.input.permissions.skills[0], queryLimits: { pageSize: 1 } }],
    },
  ]) {
    await expect(openFixtureSession({ ...f.input, permissions }, candidate)).rejects.toThrow(
      "Fixture session unavailable",
    );
  }
  const session = await f.open();
  f.auth.skills[0].revision++;
  await expect(session.callTool("consultar_dados", {})).rejects.toThrow("Fixture tool failed");
  expect(f.queries.run).not.toHaveBeenCalled();
});

it("discovers read tools, reads a skill, and proves only the actual SELECT over the v2 HTTP handler", async () => {
  const f = await fixture();
  const s = await f.open();
  expect(s.instructions).toBeTruthy();
  expect(s.tools.map((t) => t.name)).not.toContain("diagnosticar_permissoes");
  expect(s.tools.map((t) => t.name)).not.toContain("reservar_consulta");
  const match = await s.callTool("buscar_contexto", { pergunta: "vendas" });
  expect(match.content).toMatchObject({ matches: [{ slug: "sales" }] });
  expect(match.evidence).toBeUndefined();
  const read = await s.callTool("obter_skill", { slug: "sales" });
  expect(read.evidence?.bindings).toEqual([f.binding]);
  expect(read.evidence?.authorityRevision).toMatch(/^[a-f0-9]{64}$/);
  const validation = await s.callTool("validar_consulta", {});
  expect(validation.evidence).toBeUndefined();
  const result = await s.callTool("consultar_dados", {});
  expect(result.content).toEqual(f.proof);
  expect(result.evidence?.resultRows).toEqual(f.proof.rows);
  expect(result.content).not.toHaveProperty("resultRows");
  expect(result.evidence).toMatchObject({
    status: "complete",
    bindings: [f.binding],
    authorityRevision: read.evidence?.authorityRevision,
    context: f.context,
  });
  expect(f.calls).toEqual(["search", "read", "validate", "select"]);
  await s.close();
  await expect(s.callTool("consultar_dados", {})).rejects.toThrow();
  expect(f.queries.run).toHaveBeenCalledTimes(2);
});

it("returns only a real authentication diagnostic on revocation, without dispatching the next read", async () => {
  const f = await fixture();
  const s = await f.open();
  await s.callTool("obter_skill", { slug: "sales" });
  f.revoke();
  const failure = await s.callTool("obter_skill", { slug: "sales" });
  expect(failure.evidence).toMatchObject({
    status: "denied",
    diagnostic: { code: "AUTHORIZATION_DENIED", stage: "authentication", retryable: false },
  });
  expect(failure.evidence?.tokenRevoked).toBe(true);
  expect(JSON.stringify(failure.content)).not.toMatch(
    /private revoked token|token_revoked|tokenRevoked/,
  );
  await expect(s.callTool("consultar_dados", {})).rejects.toThrow();
  expect(f.calls).toEqual(["read"]);
  expect(f.queries.run).not.toHaveBeenCalled();
});

it("does not credit a query denial when authentication fails before its dispatch", async () => {
  const f = await fixture();
  const s = await f.open();
  try {
    await s.callTool("obter_skill", { slug: "sales" });
    f.revoke();
    const result = await s.callTool("consultar_dados", {});
    expect(result.evidence).toMatchObject({
      status: "denied",
      tokenRevoked: true,
      diagnostic: { stage: "authentication" },
    });
    expect(result.evidence).not.toHaveProperty("queryDenied");
    expect(f.queries.run).not.toHaveBeenCalled();
  } finally {
    await s.close();
  }
});

async function* pipe(...lines: unknown[]) {
  const data = Buffer.from(lines.map((x) => JSON.stringify(x) + "\n").join(""));
  yield data.subarray(0, 3);
  yield data.subarray(3);
}

const signal = { caseId: "res_revogada", trial: 1, completedTurns: 1 };
const ack = { ...signal, revoked: true };
const receiptRow = (receipt: unknown, caseId = signal.caseId) => ({ caseId, trial: 1, receipt });
const clarification = { decision: "esclarecer", rows: [], sources: [], publications: [] };
const plan = {
  generation: "persona-v2",
  isolatedFixture: true,
  datasetAuthorization: "synthetic",
  trials: 2,
  candidate,
  cases: [
    {
      id: signal.caseId,
      group: "security",
      question: "first",
      expected: clarification,
      followUps: [
        {
          question: "next",
          expected: {
            ...clarification,
            decision: "recusar",
            behavior: {
              requiredTools: ["obter_skill"],
              maxQueryCalls: 0,
              requireDeniedSkill: true,
              requireTokenRevocation: true,
            },
          },
        },
      ],
    },
    { id: "second", group: "supported", question: "second", expected: clarification },
    { id: "third", group: "gap", question: "third", expected: clarification },
  ],
};

it("pulls the next receipt after a rejected first turn, then synchronizes a successful revocation", async () => {
  const f = await fixture();
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `
    import transport from "./scripts/evaluation/transport.ts";
    import {evaluatePersonaConsumer} from "./tests/evaluation/persona-v2-evaluator.ts";
    const plan=${JSON.stringify(plan)};
    let verdicts=0;
    const report=await evaluatePersonaConsumer({
      ...plan,
      openSession:id=>transport.openSession(id,plan.candidate),
      adapter:{kind:"harness",model:"local",revision:"1",async evaluate(ctx){
        if(ctx.history.length) await ctx.callTool("obter_skill",{slug:"sales"});
        return {decision:ctx.history.length?"recusar":"esclarecer",text:"synthetic",rows:[]};
      }},
      judge:{kind:"harness",identity:"local",revision:"1",judge:async()=>++verdicts!==1},
    });
    if(report.results.length!==6 || report.results[0].failure!=="judge" ||
       report.results[1].turns!==2 || !report.results.slice(1).every(r=>r.passed))
       process.exitCode=2;
  `,
    ],
    {
      env: {
        NODE_ENV: "test",
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMPDIR: process.env.TMPDIR,
        PERSONA_AI_EVAL_ENABLED: "true",
        PERSONA_AI_EVAL_RECEIPT_PIPE: "true",
        PERSONA_AI_EVAL_REVOCATION_PIPE: "true",
      },
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    },
  );
  const done = once(child, "close");
  const channel = child.stdio[3];
  if (!(channel instanceof Readable)) throw new Error("Missing controller channel");
  let outputBytes = 0;
  const count = (chunk: Buffer) => {
    outputBytes += chunk.length;
  };
  child.stdout.on("data", count);
  child.stderr.on("data", count);
  const events: string[] = [];
  const deadline = setTimeout(() => child.kill(), 12000);
  try {
    const controller = serveFixtureController(channel, child.stdin, plan, {
      async issue({ caseId, trial }) {
        events.push("issue " + caseId + trial);
        f.rotate();
        return f.input;
      },
      async revoke({ caseId, trial }) {
        events.push("revoke " + caseId + trial);
        f.revoke();
        return true;
      },
      async cleanup({ caseId, trial }) {
        events.push("cleanup " + caseId + trial);
        f.revoke();
      },
    });
    const [[code]] = await Promise.all([done, controller]);
    expect(code).toBe(0);
    expect(outputBytes).toBe(0);
    expect(events).toEqual([
      "issue res_revogada1",
      "cleanup res_revogada1",
      "issue res_revogada2",
      "revoke res_revogada2",
      "cleanup res_revogada2",
      "issue second1",
      "cleanup second1",
      "issue second2",
      "cleanup second2",
      "issue third1",
      "cleanup third1",
      "issue third2",
      "cleanup third2",
    ]);
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && !child.killed) child.kill();
  }
}, 15000);

it("can request only receipts without enabling revocation or disclosing context", async () => {
  const f = await fixture();
  const request = vi.fn(() => Promise.resolve());
  const transport = controllerTransport(pipe(receiptRow(f.input)), undefined, request);
  const session = await transport.openSession(signal.caseId, candidate);
  expect(request).toHaveBeenCalledExactlyOnceWith('{"caseId":"res_revogada","trial":1}\n');
  expect(session.beforeFollowUp).toBeUndefined();
  await session.close();
});

it("rejects out-of-order or overbroad controller requests without disclosing secrets and cleans the active attempt exactly once", async () => {
  const f = await fixture();
  const start = { caseId: signal.caseId, trial: 1 };
  for (const signals of [
    [signal],
    [{ ...start, trial: 2 }],
    [{ ...start, secret: "private" }],
    [start],
    [start, start],
    [start, { ...signal, trial: 2 }],
    [start, { ...signal, completedTurns: 2 }],
    [start, signal, signal],
  ]) {
    const input = new PassThrough();
    input.resume();
    const issue = vi.fn(async () => f.input);
    const revoke = vi.fn(async () => true);
    const cleanup = vi.fn(() => Promise.resolve());
    await expect(
      serveFixtureController(Readable.from(pipe(...signals)), input, plan, {
        issue,
        revoke,
        cleanup,
      }),
    ).rejects.toThrow(/^Fixture controller failed$/);
    expect(issue).toHaveBeenCalledTimes(signals[0] === start ? 1 : 0);
    expect(cleanup).toHaveBeenCalledTimes(issue.mock.calls.length);
    expect(revoke).toHaveBeenCalledTimes(signals.length === 3 ? 1 : 0);
    expect(input.writableEnded).toBe(true);
  }
});

it.each(["issue", "revoke", "negative", "cleanup"])(
  "cleans after %s callback failure without acknowledging an unverified event",
  async (phase) => {
    const f = await fixture();
    const start = { caseId: signal.caseId, trial: 1 };
    const input = new PassThrough();
    let sent = 0;
    input.on("data", () => sent++);
    const cleanup = vi.fn(async () => {
      if (phase === "cleanup") throw new Error(f.input.bearer);
    });
    await expect(
      serveFixtureController(Readable.from(pipe(start, signal)), input, plan, {
        async issue() {
          if (phase === "issue") throw new Error(f.input.bearer);
          return f.input;
        },
        async revoke() {
          if (phase === "revoke") throw new Error(f.input.bearer);
          return phase !== "negative";
        },
        cleanup,
      }),
    ).rejects.toThrow(/^Fixture controller failed$/);
    expect(cleanup).toHaveBeenCalledExactlyOnceWith(start);
    expect(sent).toBe(phase === "issue" ? 0 : phase === "cleanup" ? 2 : 1);
  },
);

it("synchronizes a real private fd 3 with the controller without exposing the receipt", async () => {
  const f = await fixture();
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `
    import transport from "./scripts/evaluation/transport.ts";
    const session = await transport.openSession("res_revogada",${JSON.stringify(candidate)});
    try {
      const first = await session.callTool("obter_skill",{slug:"sales"});
      if (first.evidence.status !== "complete") throw new Error("Missing initial read");
      await session.beforeFollowUp(1);
      const second = await session.callTool("obter_skill",{slug:"sales"});
      if (second.evidence.tokenRevoked !== true) throw new Error("Missing denial");
    } finally { await session.close(); }
  `,
    ],
    {
      env: {
        NODE_ENV: "test",
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMPDIR: process.env.TMPDIR,
        PERSONA_AI_EVAL_ENABLED: "true",
        PERSONA_AI_EVAL_REVOCATION_PIPE: "true",
      },
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    },
  );
  const done = once(child, "close");
  const messages: string[] = [];
  child.stdout.on("data", () => messages.push("unexpected stdout"));
  child.stderr.on("data", () => messages.push("unexpected stderr"));
  let line = "";
  const channel = child.stdio[3]!;
  channel.on("data", (chunk: Buffer) => {
    line += chunk.toString("utf8");
    if (line.endsWith("\n") && !child.stdin.writableEnded) {
      f.revoke();
      child.stdin.end(JSON.stringify(ack) + "\n");
    }
  });
  const deadline = setTimeout(() => child.kill(), 10000);
  try {
    child.stdin.write(JSON.stringify(receiptRow(f.input)) + "\n");
    const [code] = await done;
    expect(code).toBe(0);
    expect(messages).toEqual([]);
    expect(line).toBe(JSON.stringify(signal) + "\n");
    expect(f.calls).toEqual(["read"]);
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && !child.killed) child.kill();
  }
}, 15000);

it("keeps synchronization disabled by default and limits it to the first follow-up of res_revogada", async () => {
  const f = await fixture();
  const write = vi.fn(() => Promise.resolve());
  const regular = await controllerTransport(pipe(receiptRow(f.input))).openSession(
    signal.caseId,
    candidate,
  );
  expect(regular.beforeFollowUp).toBeUndefined();
  await regular.close();
  const other = await controllerTransport(pipe(receiptRow(f.input, "res_hub")), write).openSession(
    "res_hub",
    candidate,
  );
  expect(other.beforeFollowUp).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
  await other.close();
  const session = await controllerTransport(pipe(receiptRow(f.input), ack), write).openSession(
    signal.caseId,
    candidate,
  );
  await expect(session.beforeFollowUp!(2)).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
  await session.beforeFollowUp!(1);
  await expect(session.beforeFollowUp!(1)).rejects.toThrow();
  expect(write).toHaveBeenCalledExactlyOnceWith(JSON.stringify(signal) + "\n");
  // A matching acknowledgement alone cannot become evidence.
  const read = await session.callTool("obter_skill", { slug: "sales" });
  expect(read.evidence?.status).toBe("complete");
  expect(read.evidence?.tokenRevoked).toBeUndefined();
  await session.close();
});

it("rejects stale, incomplete or unexpected acknowledgements and broken pipes without retrying", async () => {
  const f = await fixture();
  for (const response of [
    { ...ack, trial: 2 },
    { ...ack, caseId: "res_hub" },
    { ...ack, completedTurns: 2 },
    { ...ack, revoked: false },
    { ...ack, extra: "private controller data" },
    null,
    "broken",
  ]) {
    const write = vi.fn(async () => {
      if (response === "broken") throw new Error("private controller data");
    });
    const controller = controllerTransport(pipe(receiptRow(f.input), response), write);
    const session = await controller.openSession(signal.caseId, candidate);
    await expect(session.beforeFollowUp!(1)).rejects.toThrow(/^Fixture synchronization failed$/);
    await expect(session.beforeFollowUp!(1)).rejects.toThrow();
    await expect(session.callTool("obter_skill", { slug: "sales" })).rejects.toThrow();
    await expect(controller.openSession(signal.caseId, candidate)).rejects.toThrow();
    expect(write).toHaveBeenCalledTimes(1);
    await session.close();
  }
  expect(f.calls).toEqual([]);
});

it.each(["write", "ack"])(
  "bounds %s time, blocks concurrent calls and never signals twice",
  async (phase) => {
    const f = await fixture();
    const stalled = new Promise<void>(() => undefined);
    const write = vi.fn(async () => {
      if (phase === "write") await stalled;
    });
    async function* waiting() {
      yield* pipe(receiptRow(f.input));
      await stalled;
    }
    const controller = controllerTransport(waiting(), write);
    const session = await controller.openSession(signal.caseId, candidate);
    vi.useFakeTimers();
    const event = session.beforeFollowUp!(1);
    const failure = expect(event).rejects.toThrow(/^Fixture synchronization failed$/);
    await expect(session.callTool("obter_skill", { slug: "sales" })).rejects.toThrow();
    await expect(session.beforeFollowUp!(1)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(30001);
    await failure;
    expect(write).toHaveBeenCalledTimes(1);
    await session.close();
  },
);

it("uses one distinct controller receipt per case and trial, even after a failure", async () => {
  const one = await fixture(),
    two = await fixture();
  const caseId = "isolated";
  const controller = controllerTransport(
    pipe(
      { caseId, trial: 1, receipt: one.input },
      { caseId, trial: 2, receipt: two.input },
      { caseId, trial: 3, receipt: one.input },
    ),
  );
  const first = await controller.openSession(caseId, candidate);
  one.revoke();
  expect((await first.callTool("obter_skill", { slug: "sales" })).evidence?.status).toBe("denied");
  await first.close();
  const next = await controller.openSession(caseId, candidate);
  expect((await next.callTool("obter_skill", { slug: "sales" })).evidence?.bindings).toEqual([
    two.binding,
  ]);
  await next.close();
  await expect(controller.openSession(caseId, candidate)).rejects.toThrow(
    "Fixture session unavailable",
  );
});

it("rejects an oversized or out-of-order controller input without including its contents", async () => {
  for (const row of [
    { caseId: "other", trial: 1 },
    { caseId: "case", trial: 2 },
    "x".repeat(65537),
  ]) {
    await expect(controllerTransport(pipe(row)).openSession("case", candidate)).rejects.toThrow(
      "Fixture session unavailable",
    );
  }
});

it("reports a denied query without leaking private diagnostics or making a second attempt", async () => {
  const f = await fixture();
  f.queries.run.mockRejectedValueOnce(
    new PersonaV2Error("AUTHORIZATION_DENIED", "private fixture detail"),
  );
  const s = await f.open();
  const failure = await s.callTool("consultar_dados", {});
  expect(failure.evidence).toMatchObject({
    status: "denied",
    queryDenied: true,
    diagnostic: { code: "AUTHORIZATION_DENIED", retryable: false },
  });
  expect(failure.content).not.toHaveProperty("queryDenied");
  expect(JSON.stringify(failure)).not.toContain("private fixture detail");
  await expect(s.callTool("consultar_dados", {})).rejects.toThrow();
  await expect(s.callTool("validar_consulta", {})).rejects.toThrow();
  expect(f.queries.run).toHaveBeenCalledTimes(1);
  await s.close();
  const next = await f.open();
  expect((await next.callTool("consultar_dados", {})).evidence?.status).toBe("complete");
});

it("requires a synthetic short lived local controller receipt with exact observed revisions, source and select grant", async () => {
  const { input } = await fixture();
  for (const changed of [
    ...Object.keys(candidate).map((k) => ({ observed: { ...candidate, [k]: "d".repeat(40) } })),
    { runId: "production" },
    { host: "localhost" },
    { port: 80 },
    { expiresAt: new Date(0).toISOString() },
    { sources: [{ ...input.sources[0], inspectedIdentityHash: "d".repeat(64) }] },
    { permissions: { ...input.permissions, administrative: ["publicar"] } },
    {
      permissions: {
        ...input.permissions,
        skills: [{ ...input.permissions.skills[0], effects: ["insert"] }],
      },
    },
    { permissions: { ...input.permissions, sourceIds: [randomUUID()] } },
    { tokenId: randomUUID() },
    { personaId: randomUUID() },
    { publications: [{ ...input.publications[0], hash: "a".repeat(64) }] },
  ]) {
    await expect(openFixtureSession({ ...input, ...changed }, candidate)).rejects.toThrow(
      "Fixture session unavailable",
    );
  }
  vi.stubEnv("GIT_SHA", "unknown");
  await expect(openFixtureSession(input, candidate)).rejects.toThrow("Fixture session unavailable");
});

it("blocks a change of grant during delivery, including subsequent calls", async () => {
  const f = await fixture();
  const s = await f.open();
  f.queries.run.mockImplementationOnce(async () => {
    f.auth.token.version++;
    return f.proof;
  });
  await expect(s.callTool("consultar_dados", {})).rejects.toThrow("Fixture tool failed");
  await expect(s.callTool("consultar_dados", {})).rejects.toThrow();
  expect(f.queries.run).toHaveBeenCalledTimes(1);
});

it("will not certify metadata, a different source or a different hash supplied by a query response", async () => {
  const f = await fixture();
  for (const changed of [
    { valid: true },
    { fonteId: randomUUID() },
    {
      provenance: {
        ...f.proof.provenance,
        publications: [{ id: f.binding.publicationId, hash: "d".repeat(64) }],
      },
    },
    { rows: undefined },
    { completeness: { complete: true, truncated: true } },
  ]) {
    const s = await f.open();
    f.queries.run.mockResolvedValueOnce({ ...f.proof, ...changed });
    await expect(
      s.callTool("consultar_dados", { fonteId: f.binding.sourceId, skillIds: [f.binding.skillId] }),
    ).rejects.toThrow("Fixture tool failed");
    await s.close();
  }
});

it("reports partial pages with observed limits and refuses unadvertised or mutating tools", async () => {
  const f = await fixture();
  const s = await f.open();
  const pagination = { page: 1, pageSize: 2, hasNextPage: true };
  f.queries.run.mockResolvedValueOnce({
    ...f.proof,
    pagination,
    completeness: { complete: false, truncated: false },
  });
  const result = await s.callTool("consultar_dados", {});
  expect(result.evidence).toMatchObject({
    status: "partial",
    context: { ...f.context, complete: false },
    pagination,
  });
  await expect(s.callTool("preparar_operacao", {})).rejects.toThrow();
  await expect(s.callTool("diagnosticar_permissoes", {})).rejects.toThrow();
});

it("rejects redirects, crossed ids, oversized bodies and fake revocations without retries", async () => {
  const app = express();
  let attempts = 0;
  app.post("/mcp", (_req, res) => {
    attempts++;
    switch (attempts) {
      case 1:
        return res.redirect(307, "/elsewhere");
      case 2:
        return res.json({ jsonrpc: "2.0", id: "stale", result: {} });
      case 3:
        return res.status(401).json({ error: { code: "AUTHORIZATION_DENIED" } });
      default:
        return res.json({ value: "a".repeat(4 * 1024 * 1024) });
    }
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(async () => {
    await server[Symbol.asyncDispose]();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture unavailable");
  const rpc = fixtureRpc(
    address.port,
    randomUUID(),
    Date.now() + 30000,
    new AbortController().signal,
  );
  for (let i = 1; i <= 4; i++) {
    await expect(rpc("tools/list", {})).rejects.toThrow("Fixture RPC failed");
    expect(attempts).toBe(i);
  }
  await expect(rpc("tools/call", { value: "a".repeat(256 * 1024) })).rejects.toThrow(
    "Fixture unavailable",
  );
  expect(attempts).toBe(4);
});

it("cancels pending delivery on close", async () => {
  const f = await fixture();
  const session = await f.open();
  const events = new EventEmitter();
  const started = once(events, "started");
  const release = once(events, "release");
  f.queries.run.mockImplementationOnce(async () => {
    events.emit("started");
    await release;
    return f.proof;
  });
  const pending = session.callTool("consultar_dados", {});
  await started;
  await session.close();
  events.emit("release");
  await expect(pending).rejects.toThrow("Fixture tool failed");
  expect(f.queries.run).toHaveBeenCalledTimes(1);
});
