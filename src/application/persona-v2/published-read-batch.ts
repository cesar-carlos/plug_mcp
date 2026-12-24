import { z } from "zod";
import { canonicalJson } from "../../domain/persona-v2/catalog.js";
import { PersonaV2Error, type Source } from "../../domain/persona-v2/model.js";
import { queryLimits, type QueryLimits } from "../../domain/persona-v2/execution-limits.js";
import type { SourceQueryLease } from "../../domain/ports/source-query.port.js";
import { PublishedReadStructureMismatch } from "../../domain/ports/plug-server-gateway.port.js";
import type {
  PublishedReadCommand,
  SqlExecuteResult,
} from "../../domain/ports/plug-server-gateway.port.js";
import type { SourceQueryResponse } from "./source-query.js";
import { queryResponseBytes } from "./query-response-size.js";

export const publishedReadSchema = z.strictObject({
  fonteId: z.uuid(),
  itens: z
    .array(
      z.strictObject({
        skillId: z.uuid(),
        publicationId: z.uuid(),
        params: z
          .record(
            z.string().regex(/^[a-z_][a-z0-9_$]*$/),
            z.union([z.string().max(16384), z.number().finite(), z.boolean(), z.null()]),
          )
          .optional(),
      }),
    )
    .min(2)
    .max(4),
  maxRows: z.number().int().min(2).max(500).optional(),
  maxBytes: z.number().int().positive().max(4194304).optional(),
  timeoutMs: z.number().int().positive().max(60000).optional(),
});
type Input = z.infer<typeof publishedReadSchema>;
interface Ready {
  source: Source;
  lease: SourceQueryLease;
  read: PublishedReadCommand;
  limits: QueryLimits;
  check: () => Promise<void>;
  suspend: () => Promise<void>;
}
export interface ReadStep {
  publicationId: string;
  signal: AbortSignal;
  submit: (ready: Ready) => Promise<SqlExecuteResult>;
}
const denied = () =>
  new PersonaV2Error(
    "STALE_AUTHORIZATION",
    "Verifique se todas as publicações pertencem à mesma fonte e continuam concedidas.",
  );
const exceeded = () =>
  new PersonaV2Error(
    "BUDGET_EXCEEDED",
    "O conjunto de consultas excede o limite comum. Reduza a seleção.",
  );

/** Wait for every authorized plan. Neither preflight failure nor transport failure falls back to individual queries. */
export interface PublishedReadOutput {
  fonteId: string;
  mesmoSnapshot: false;
  limites: QueryLimits;
  resultados: SourceQueryResponse[];
}
export async function publishedReadBatch(
  raw: Input,
  signal: AbortSignal | undefined,
  prepare: (input: Input["itens"][number], step: ReadStep) => Promise<SourceQueryResponse>,
): Promise<PublishedReadOutput> {
  const input = publishedReadSchema.parse(raw);
  const start = Date.now();
  const count = input.itens.length;
  const stop = new AbortController();
  const combined = AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]);
  const slots = new Map<number, Ready>();
  let resolve!: (results: SqlExecuteResult[]) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<SqlExecuteResult[]>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  const reply = { promise, resolve, reject };
  const budget = () =>
    queryLimits(
      {
        maxRows: input.maxRows ?? 100,
        maxBytes: input.maxBytes ?? 1048576,
        timeoutMs: input.timeoutMs ?? 30000,
      },
      ...Array.from(slots.values(), (s) => s.limits),
    );
  function remaining() {
    const ms = budget().timeoutMs - (Date.now() - start);
    if (combined.aborted || ms < 1) throw exceeded();
    return ms;
  }
  const ordered = () => input.itens.map((_, i) => slots.get(i)!);
  async function check() {
    remaining();
    await Promise.all(ordered().map((s) => s.check()));
    remaining();
  }
  async function dispatch() {
    const group = ordered();
    const first = group[0]!;
    const send = first.lease.executePublishedReads?.bind(first.lease);
    if (
      !send ||
      !first.lease.policyFingerprint ||
      group.some(
        (s) =>
          s.source.id !== input.fonteId ||
          !s.lease.executePublishedReads ||
          canonicalJson(s.source) !== canonicalJson(first.source) ||
          s.lease.policyFingerprint !== first.lease.policyFingerprint,
      )
    )
      throw denied();
    const maxRows = Math.floor(budget().maxRows / count);
    if (maxRows < 1) throw exceeded();
    await check();
    const results = await send(
      group.map((s) => ({ ...s.read, maxRows })),
      remaining(),
    ).catch(async (error: unknown) => {
      if (error instanceof PublishedReadStructureMismatch) {
        const indices = new Set(error.indices);
        await Promise.all(
          group
            .filter((s, i) => indices.has(i) && !!s.read.expectedStructure)
            .map((s) => s.suspend()),
        );
        throw denied();
      }
      throw error;
    });
    if (
      results.length !== count ||
      results.some((item) => item.pagination !== undefined || item.rows.length > maxRows)
    )
      throw exceeded();
    return results.map((result) => ({
      ...result,
      effectiveMaxRows: Math.min(maxRows, result.effectiveMaxRows ?? maxRows),
    }));
  }
  const pending = input.itens.map((item, index) =>
    prepare(item, {
      publicationId: item.publicationId,
      signal: combined,
      submit: async (ready) => {
        if (combined.aborted || slots.has(index)) throw denied();
        slots.set(index, ready);
        if (slots.size === count) void dispatch().then(reply.resolve, reply.reject);
        return (await reply.promise)[index]!;
      },
    }),
  );
  try {
    const results = await Promise.all(pending);
    await check();
    const output: PublishedReadOutput = {
      fonteId: input.fonteId,
      mesmoSnapshot: false,
      limites: budget(),
      resultados: results,
    };
    if (queryResponseBytes(output, false) > output.limites.maxBytes) throw exceeded();
    remaining();
    return output;
  } finally {
    stop.abort();
    if (slots.size) reply.reject(denied());
  }
}
