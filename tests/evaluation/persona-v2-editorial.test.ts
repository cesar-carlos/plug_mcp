import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { editorialIndicators } from "../../src/application/persona-v2/editorial-discovery.js";
import type { PersonaTransaction } from "../../src/domain/ports/persona-v2.port.js";
import { indicatorCrypto, indicatorProfile } from "./persona-v2-indicators.js";

it("keeps both net revenue definitions and rechecks the exact publication for copying", async () => {
  const first = indicatorProfile("recent");
  const second = indicatorProfile("previous");
  const versions = [first, second].map(({ publication }) => ({
    ...publication,
    id: randomUUID(),
    skillId: randomUUID(),
  }));
  const drafts = versions.map((v) => ({
    id: v.skillId,
    kind: "consulta",
    revision: 3,
    activePublicationId: v.id,
    training: v.package.training,
  }));
  const tx = {
    listSources: async () => [first.source, second.source],
    catalog: {
      list: async () => drafts,
      find: async (_persona: string, id: string) => drafts.find((d) => d.id === id),
      publication: async (_persona: string, id: string) => versions.find((v) => v.id === id),
    },
  } as unknown as PersonaTransaction;
  const read = (expectedPublication?: unknown) =>
    editorialIndicators(
      tx,
      { crypto: indicatorCrypto },
      "owner",
      first.source.personaId,
      drafts[0]!.id,
      { expectedRevision: 3, expectedPublication },
    );
  expect((await read()).publications.map((p) => p.metrics)).toEqual([
    [first.metric],
    [second.metric],
  ]);
  const { id, skillId, hash } = versions[0]!;
  expect((await read({ id, skillId, hash })).publications).toMatchObject([
    { id, skillId, hash, metrics: [first.metric] },
  ]);
  versions[0]!.hash = "f".repeat(64);
  await expect(read({ id, skillId, hash })).rejects.toMatchObject({ code: "OPERATION_CONFLICT" });
  expect((await read()).publications).toMatchObject([{ metrics: [second.metric] }]);
});
