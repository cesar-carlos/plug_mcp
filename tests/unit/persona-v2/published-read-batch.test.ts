import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { publishedReadBatch } from "../../../src/application/persona-v2/published-read-batch.js";
import { PublishedReadStructureMismatch } from "../../../src/domain/ports/plug-server-gateway.port.js";
import { queryLimits } from "../../../src/domain/persona-v2/execution-limits.js";
import type { Source } from "../../../src/domain/persona-v2/model.js";

function fixture(scenario: string) {
  const source: Source = {
    id: randomUUID(),
    personaId: randomUUID(),
    agentId: randomUUID(),
    physicalSourceId: randomUUID(),
    database: "fixture",
    name: "local",
    purpose: "test",
    environment: "test",
    dialect: "postgres",
    credentialId: randomUUID(),
    credentialVersion: 1,
    authorizationVersion: 1,
    active: true,
  };
  const itens = [0, 1].map(() => ({ skillId: randomUUID(), publicationId: randomUUID() }));
  const stop = new AbortController();
  const suspend = vi.fn(async (_k: number) => undefined);
  const dispatch = vi.fn(async () => {
    if (scenario === "structure") throw new PublishedReadStructureMismatch([1]);
    if (scenario === "timeout") stop.abort();
    return itens.map(() => ({ columns: ["n"], rows: [{ n: 1 }] }));
  });
  const run = () =>
    publishedReadBatch({ fonteId: source.id, itens }, stop.signal, async (item, step) => {
      const index = item.skillId === itens[0]!.skillId ? 0 : 1;
      if (index === 1 && scenario === "invalid") throw Error("invalid");
      const maxRows = index === 0 ? 20 : 5;
      const changed = index === 1 && scenario === "rotate";
      const result = await step.submit({
        source: changed ? { ...source, credentialVersion: 2 } : source,
        read: {
          sql: "SELECT 1 AS n",
          params: {},
          maxRows,
          ...(scenario === "structure"
            ? { expectedStructure: { version: 1 as const, resources: [] } }
            : {}),
        },
        limits: queryLimits({ maxRows, maxBytes: scenario === "bytes" ? 100 : 10000 }),
        lease: {
          policyFingerprint: index === 1 && scenario === "policy" ? "other" : "same",
          execute: async () => {
            throw Error("single");
          },
          executePublishedReads: dispatch,
          revalidate: async () => undefined,
        },
        suspend: () => suspend(index),
        check: async () => {
          if (index === 1 && scenario === "revoke" && dispatch.mock.calls.length)
            throw Error("revoked");
        },
      });
      return {
        fonteId: source.id,
        rows: result.rows,
        completeness: { complete: true, truncated: false },
        provenance: {
          sourceId: source.id,
          dialect: source.dialect,
          readAt: "local",
          publications: [{ id: item.publicationId, hash: "hash" }],
        },
      };
    });
  return { run, dispatch, suspend };
}
it.each(["rotate", "policy", "invalid"])(
  "F08 %s bloqueia o conjunto antes da rede",
  async (reason) => {
    const f = fixture(reason);
    await expect(f.run()).rejects.toThrow();
    expect(f.dispatch).not.toHaveBeenCalled();
  },
);
it.each(["revoke", "bytes", "timeout", "structure"])(
  "F08 %s impede entrega parcial e reenvio",
  async (reason) => {
    const f = fixture(reason);
    await expect(f.run()).rejects.toThrow();
    expect(f.dispatch).toHaveBeenCalledTimes(1);
    if (reason === "structure") expect(f.suspend.mock.calls).toEqual([[1]]);
  },
);
it("F08 divide o menor teto entre todos os itens", async () => {
  const f = fixture("ok");
  await expect(f.run()).resolves.toMatchObject({ limites: { maxRows: 5 } });
  expect(f.dispatch).toHaveBeenCalledWith(
    [expect.objectContaining({ maxRows: 2 }), expect.objectContaining({ maxRows: 2 })],
    expect.any(Number),
  );
});
