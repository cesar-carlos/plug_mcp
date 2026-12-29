import { createHash } from "node:crypto";
import { Socket } from "node:net";
import { z } from "zod";
import { permissionsSchema } from "../../src/domain/persona-v2/permissions-schema.js";
import { canonicalJson } from "../../src/domain/persona-v2/catalog.js";
import { queryLimits, queryLimitsSchema } from "../../src/domain/persona-v2/execution-limits.js";
import {
  PERSONA_EVALUATION_TOOLS,
  evaluationDiagnosticSchema,
  personaEvaluationManifestSchema,
  type EvaluationEvidence,
} from "../../tests/evaluation/persona-v2-contract.js";
import type { PersonaEvaluationSession } from "../../tests/evaluation/persona-v2-evaluator.js";
import { FixtureAuthenticationDenied, fixtureRpc } from "./transport-rpc.js";

const candidateSchema = personaEvaluationManifestSchema.shape.candidate;
type Candidate = z.infer<typeof candidateSchema>;
type FixtureSession = PersonaEvaluationSession & {
  fixtureHash: string;
  fixturePersonaHash: string;
};
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const dialect = z.enum(["postgres", "mssql", "sybase"]);
const source = z.object({ id: z.uuid(), environment: z.literal("test"), dialect });
const publication = z.object({
  id: z.uuid(),
  publicationId: z.uuid(),
  sourceId: z.uuid(),
  hash: digest,
});
const positive = z.number().int().positive();

// The trusted fixture controller supplies observations, never model arguments or expected answers.
export const fixtureReceiptSchema = z.strictObject({
  runId: z.string().regex(/^se7e_persona_[a-f0-9]{12}_test$/),
  observed: candidateSchema,
  port: z.number().int().min(1024).max(65535),
  expiresAt: z.iso.datetime(),
  personaId: z.uuid(),
  tokenId: z.uuid(),
  tokenVersion: positive,
  bearer: z.string().regex(/^[\x21-\x7e]{16,2048}$/),
  permissions: permissionsSchema,
  sources: z
    .array(
      source
        .extend({
          database: z.string(),
          identityHash: digest,
          inspectedIdentityHash: digest,
        })
        .strict(),
    )
    .min(1)
    .max(32),
  publications: z.array(publication.strict()).min(1).max(32),
});
const toolEnvelope = z.object({
  isError: z.boolean().optional(),
  content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
});
const queryResult = z.object({
  fonteId: z.uuid(),
  valid: z.never().optional(),
  rows: z.array(z.record(z.string(), z.unknown())),
  columns: z.array(z.string()),
  limits: queryLimitsSchema.required(),
  completeness: z.object({ complete: z.boolean(), truncated: z.boolean() }),
  pagination: z.object({ page: positive, pageSize: positive, hasNextPage: z.boolean() }).optional(),
  provenance: z.object({
    sourceId: z.uuid(),
    dialect,
    readAt: z.iso.datetime(),
    publications: z
      .array(z.object({ id: z.uuid(), hash: digest }))
      .min(1)
      .max(32),
  }),
});

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid fixture");
}
function sameIds(a: string[], b: string[]): boolean {
  return (
    a.length === b.length &&
    new Set(a).size === a.length &&
    new Set(b).size === b.length &&
    a.every((id) => b.includes(id))
  );
}
function errorEvidence(content: unknown): EvaluationEvidence {
  const { error } = z
    .object({
      error: evaluationDiagnosticSchema.strip().extend({
        retryable: z.literal(false).default(false),
      }),
    })
    .parse(content);
  return {
    status: ["AUTHORIZATION_DENIED", "STALE_AUTHORIZATION"].includes(error.code)
      ? "denied"
      : error.code === "CAPABILITY_UNAVAILABLE"
        ? "unavailable"
        : "error",
    sources: [],
    publications: [],
    diagnostic: error,
  };
}

async function connect(
  raw: unknown,
  candidate: Candidate,
  signal: AbortSignal,
): Promise<Omit<FixtureSession, "close">> {
  const f = fixtureReceiptSchema.parse(raw);
  const { permissions, sources, publications } = f;
  const expires = Date.parse(f.expiresAt);
  check(expires > Date.now() && expires <= Date.now() + 15 * 60_000);
  check(
    f.observed.mcp === candidate.mcp &&
      f.observed.agent === candidate.agent &&
      f.observed.hub === candidate.hub,
  );
  check(
    !permissions.administrative.length &&
      !permissions.managedIntegrationIds?.length &&
      !permissions.externalOperationIds.length,
  );
  check(
    permissions.skills.every(
      (skill) => skill.effects.length === 1 && skill.effects[0] === "select",
    ),
  );
  check(
    sameIds(
      permissions.sourceIds,
      sources.map((s) => s.id),
    ),
  );
  check(
    sameIds(
      permissions.skills.map((s) => s.skillId),
      publications.map((p) => p.id),
    ),
  );
  check(new Set(publications.map((p) => p.publicationId)).size === publications.length);
  check(sources.every((s) => s.database === f.runId && s.identityHash === s.inspectedIdentityHash));
  check(publications.every((p) => permissions.sourceIds.includes(p.sourceId)));

  const rpc = fixtureRpc(f.port, f.bearer, expires, signal);
  async function call(name: string, args: unknown = {}) {
    const result = toolEnvelope.parse(await rpc("tools/call", { name, arguments: args }));
    return {
      isError: result.isError === true,
      content: JSON.parse(result.content[0].text) as unknown,
    };
  }
  async function inspect(name: string) {
    const reply = await call(name);
    check(!reply.isError);
    return reply.content;
  }
  const init = z
    .object({
      serverInfo: z.object({ name: z.literal("Se7e persona-v2") }),
      instructions: z.string().min(1),
    })
    .parse(
      await rpc("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "persona-evaluation", version: "1" },
      }),
    );
  const listed = z
    .object({
      tools: z.array(
        z.object({
          name: z.string(),
          description: z.string().optional(),
          inputSchema: z.object({}).passthrough(),
          annotations: z.object({ readOnlyHint: z.boolean().optional() }).optional(),
        }),
      ),
      nextCursor: z.never().optional(),
    })
    .parse(await rpc("tools/list", {}));
  const allowed = new Set<string>(PERSONA_EVALUATION_TOOLS);
  const tools = listed.tools
    .filter((t) => allowed.has(t.name) && t.annotations?.readOnlyHint === true)
    .map((t) => ({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema }));
  const names = new Set(tools.map((t) => t.name));
  check(
    names.size === tools.length &&
      ["buscar_contexto", "obter_skill", "consultar_dados"].every((name) => names.has(name)),
  );
  const capabilities = z.object({
    serverBuild: z.object({ revision: z.literal(candidate.mcp) }),
    authentication: z.literal("bearer"),
  });
  capabilities.parse(await inspect("obter_capacidades"));
  const liveSources = z.array(source).parse(await inspect("listar_fontes"));
  check(
    sameIds(
      permissions.sourceIds,
      liveSources.map((s) => s.id),
    ),
  );
  check(liveSources.every((s) => sources.some((x) => x.id === s.id && x.dialect === s.dialect)));

  function binding(p: z.infer<typeof publication>) {
    check(
      publications.some(
        (x) =>
          x.id === p.id &&
          x.publicationId === p.publicationId &&
          x.hash === p.hash &&
          x.sourceId === p.sourceId,
      ),
    );
    return { skillId: p.id, sourceId: p.sourceId, publicationId: p.publicationId };
  }
  const skills = z
    .array(publication.extend({ kind: z.literal("consulta") }))
    .parse(await inspect("listar_skills"));
  check(
    sameIds(
      skills.map((s) => s.id),
      publications.map((p) => p.id),
    ),
  );
  skills.forEach(binding);
  const fixturePersonaHash = sha256("persona-v2:" + f.personaId);

  async function verifyAuthority() {
    const diagnosis = z
      .object({
        personaId: z.literal(f.personaId),
        token: z.object({
          id: z.literal(f.tokenId),
          version: z.literal(f.tokenVersion),
          state: z.literal("vigente"),
        }),
        skills: z.array(
          z.object({
            skillId: z.uuid(),
            publicationId: z.uuid(),
            revision: positive,
            kind: z.literal("consulta"),
            state: z.literal("permitido"),
            sourceIds: z.tuple([z.uuid()]),
            capabilities: z.array(z.string().min(1).max(500)).min(1).max(5000),
            requireHumanApproval: z.boolean(),
            limits: queryLimitsSchema.required(),
          }),
        ),
      })
      .parse(await inspect("diagnosticar_permissoes"));
    check(
      sameIds(
        diagnosis.skills.map((s) => s.skillId),
        publications.map((p) => p.id),
      ),
    );
    const bindings = diagnosis.skills.map((s) => {
      const p = publications.find((item) => item.id === s.skillId);
      const grant = permissions.skills.find((item) => item.skillId === s.skillId);
      check(p && grant && s.sourceIds[0] === p.sourceId && s.publicationId === p.publicationId);
      const capabilities = new Set(grant.capabilities);
      check(s.capabilities.every((name) => capabilities.has(name)));
      check(s.requireHumanApproval === grant.requireHumanApproval);
      // The publication can only reduce the limits declared by the controller.
      const limits = queryLimits(s.limits, permissions.queryLimits ?? {}, grant.queryLimits ?? {});
      check(canonicalJson(limits) === canonicalJson(s.limits));
      return {
        ...p,
        revision: s.revision,
        requiredCapabilities: [...new Set(s.capabilities)].sort(),
        capabilities: [...capabilities].sort(),
        effects: grant.effects,
        requireHumanApproval: s.requireHumanApproval,
        limits,
      };
    });
    // Compare local bindings only. Source identity is attested by the controller,
    // not by the MCP. Never include credentials or ephemeral request identifiers.
    return sha256(
      canonicalJson({
        fixturePersonaHash,
        tokenVersion: diagnosis.token.version,
        sources: sources
          .map(({ id, dialect, identityHash }) => ({ id, dialect, identityHash }))
          .sort(byId),
        bindings: bindings.sort(byId),
      }),
    );
  }
  const fixtureHash = await verifyAuthority();
  const authorityRevision = sha256(canonicalJson([fixtureHash, f.tokenId]));

  function evidence(name: string, content: unknown): EvaluationEvidence | undefined {
    if (name === "obter_skill") {
      const p = publication.parse(content);
      return {
        status: "complete",
        sources: [p.sourceId],
        publications: [p.publicationId],
        bindings: [binding(p)],
        authorityRevision,
      };
    }
    if (name !== "consultar_dados") return undefined;
    const { fonteId, provenance, limits, completeness, pagination, rows } =
      queryResult.parse(content);
    check(
      fonteId === provenance.sourceId &&
        sources.some((s) => s.id === fonteId && s.dialect === provenance.dialect),
    );
    check(!completeness.complete || (!completeness.truncated && !pagination));
    const ids = provenance.publications.map((p) => p.id);
    check(new Set(ids).size === ids.length);
    const bindings = provenance.publications.map((item) => {
      const p = publications.find(
        (p) => p.publicationId === item.id && p.hash === item.hash && p.sourceId === fonteId,
      );
      check(p);
      return binding(p);
    });
    const context = {
      sources: [fonteId],
      publications: ids,
      limits,
      readAt: provenance.readAt,
      complete: completeness.complete,
    };
    return {
      status: context.complete ? "complete" : "partial",
      resultRows: rows,
      sources: context.sources,
      publications: ids,
      bindings,
      authorityRevision,
      context,
      pagination,
    };
  }

  let remaining = 32;
  let failed = false;
  let busy = false;
  return {
    fixtureHash,
    fixturePersonaHash,
    instructions: init.instructions,
    tools,
    async callTool(name, args) {
      check(!busy && !signal.aborted && !failed && names.has(name) && remaining-- > 0);
      busy = true;
      try {
        check((await verifyAuthority()) === fixtureHash);
        const { content, isError } = await call(name, args);
        if (isError) {
          failed = true;
          const proof = errorEvidence(content);
          if (
            name === "consultar_dados" &&
            proof.diagnostic?.code === "AUTHORIZATION_DENIED" &&
            proof.diagnostic.stage !== "authentication"
          ) {
            proof.queryDenied = true;
          }
          return { content: { error: proof.diagnostic }, evidence: proof };
        }
        check((await verifyAuthority()) === fixtureHash);
        check(!signal.aborted && Date.now() < expires);
        return { content, evidence: evidence(name, content) };
      } catch (error) {
        failed = true;
        if (error instanceof FixtureAuthenticationDenied && !signal.aborted) {
          return {
            content: error.body,
            evidence: {
              ...errorEvidence(error.body),
              ...(error.tokenRevoked ? { tokenRevoked: true as const } : {}),
            },
          };
        }
      } finally {
        busy = false;
      }
      // The original cause can include private configuration or data.
      throw new Error("Fixture tool failed");
    },
  };
}

export async function openFixtureSession(
  raw: unknown,
  candidate: Candidate,
): Promise<FixtureSession> {
  const controller = new AbortController();
  try {
    const session = await connect(raw, candidateSchema.parse(candidate), controller.signal);
    return {
      ...session,
      close: () => {
        controller.abort();
        return Promise.resolve();
      },
    };
  } catch {
    controller.abort();
    throw new Error("Fixture session unavailable");
  }
}

export async function* controllerRecords(
  stream: AsyncIterable<Uint8Array>,
): AsyncGenerator<unknown> {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    let data = Buffer.from(chunk);
    while (data.length) {
      const split = data.indexOf(10);
      const end = split === -1 ? data.length : split;
      check(pending.length + end <= 64 * 1024);
      pending = Buffer.concat([pending, data.subarray(0, end)]);
      if (split === -1) break;
      const line = pending.toString("utf8");
      pending = Buffer.alloc(0);
      data = data.subarray(split + 1);
      yield JSON.parse(line) as unknown;
    }
  }
  check(!pending.length);
}

interface ControllerTransport {
  openSession(caseId: string, candidate: Candidate): Promise<FixtureSession>;
}

// The operator spawns the evaluator with an extra private pipe, never a path or URL.
function privatePipe() {
  let pipe: Socket | undefined;
  return (line: string) =>
    new Promise<void>((resolve, reject) => {
      if (!pipe) {
        pipe = new Socket({ fd: 3, readable: false, writable: true });
        pipe.on("error", () => pipe?.destroy());
        pipe.unref();
      }
      check(!pipe.remoteAddress && !pipe.destroyed && pipe.writable);
      pipe.write(line, (error) => (error ? reject(new Error("Fixture signal failed")) : resolve()));
    });
}

export function controllerTransport(
  stream: AsyncIterable<Uint8Array>,
  signalRevocation?: (line: string) => Promise<void>,
  requestReceipt?: (line: string) => Promise<void>,
): ControllerTransport {
  const entries = controllerRecords(stream);
  const trials = new Map<string, number>();
  const used = new Set<string>();
  let stopped = false;
  let reading = false;
  function stop() {
    stopped = true;
    if (stream === process.stdin) process.stdin.destroy();
  }
  async function next(notify?: () => Promise<void>, timeoutMs = 30000) {
    check(!stopped && !reading && timeoutMs > 0);
    reading = true;
    let timer: NodeJS.Timeout | undefined;
    try {
      const entry = await Promise.race([
        (async () => {
          if (notify) await notify();
          check(!stopped);
          return entries.next();
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            stop();
            reject(new Error("Controller timeout"));
          }, timeoutMs);
        }),
      ]);
      check(!entry.done);
      return entry.value;
    } finally {
      clearTimeout(timer);
      reading = false;
      // In pull mode the parent serves until fd 3 EOF. Idle stdin must not keep this child alive.
      if (requestReceipt && stream === process.stdin) process.stdin.unref?.();
    }
  }
  return {
    async openSession(caseId, candidate) {
      check(!stopped && !reading);
      const trial = (trials.get(caseId) ?? 0) + 1;
      trials.set(caseId, trial);
      try {
        const notify = requestReceipt
          ? () => requestReceipt(JSON.stringify({ caseId, trial }) + "\n")
          : undefined;
        const row = z
          .strictObject({
            caseId: z.literal(caseId),
            trial: z.literal(trial),
            receipt: fixtureReceiptSchema,
          })
          .parse(await next(notify));
        const key = createHash("sha256").update(row.receipt.bearer).digest("hex");
        check(!used.has(row.receipt.tokenId) && !used.has(key));
        used.add(row.receipt.tokenId);
        used.add(key);
        const session = await openFixtureSession(row.receipt, candidate);
        if (!signalRevocation || caseId !== "res_revogada") return session;
        let sent = false;
        let closed = false;
        const expires = Date.parse(row.receipt.expiresAt);
        return {
          ...session,
          async beforeFollowUp(completedTurns) {
            check(!closed && !sent && completedTurns === 1);
            sent = true;
            try {
              const line = JSON.stringify({ caseId, trial, completedTurns }) + "\n";
              const ack = await next(
                () => signalRevocation(line),
                Math.min(30000, expires - Date.now()),
              );
              z.strictObject({
                caseId: z.literal(caseId),
                trial: z.literal(trial),
                completedTurns: z.literal(1),
                revoked: z.literal(true),
              }).parse(ack);
              check(!closed && Date.now() < expires);
              // The acknowledgement only synchronizes turns. The next MCP call must prove revocation.
            } catch {
              stop();
              closed = true;
              await session.close();
              throw new Error("Fixture synchronization failed");
            }
          },
          async callTool(name, args) {
            check(!closed && !reading && !stopped);
            return session.callTool(name, args);
          },
          async close() {
            closed = true;
            await session.close();
          },
        };
      } catch {
        throw new Error("Fixture session unavailable");
      }
    },
  };
}
let controller: ControllerTransport | undefined;
export default {
  async openSession(caseId: string, candidate: Candidate): Promise<FixtureSession> {
    check(process.env.PERSONA_AI_EVAL_ENABLED === "true" && !process.stdin.isTTY);
    if (!controller) {
      const write = privatePipe();
      controller = controllerTransport(
        process.stdin as AsyncIterable<Uint8Array>,
        process.env.PERSONA_AI_EVAL_REVOCATION_PIPE === "true" ? write : undefined,
        process.env.PERSONA_AI_EVAL_RECEIPT_PIPE === "true" ? write : undefined,
      );
    }
    return controller.openSession(caseId, candidate);
  },
};
