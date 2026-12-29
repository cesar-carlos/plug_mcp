import { expect, it } from "vitest";
import { knowledgeSearchTerms } from "../../src/application/persona-v2/knowledge-search.js";
import { publicationKnowledgeDocuments } from "../../src/application/persona-v2/knowledge-documents.js";
import { rankKnowledge } from "../../src/application/persona-v2/knowledge-ranking.js";
import { indicatorProfile } from "./persona-v2-indicators.js";

const recent = indicatorProfile("recent");
const previous = indicatorProfile("previous");
const unobserved = indicatorProfile("unobserved");

// Inputs are the synthetic slice already granted to each scenario, never a global directory.
function discover(question: string, visible: (typeof recent)[]) {
  const terms = knowledgeSearchTerms(question, 64);
  return visible.flatMap(({ publication, metric }) => {
    const docs = publicationKnowledgeDocuments(publication);
    const result = rankKnowledge(terms, "", docs);
    return result.itemMatches
      .filter((item) => item.id === "rule:metric:" + metric.id)
      .map((item) => ({
        publicationId: publication.id,
        origin: item.origin,
        terms: item.matchedTerms,
      }));
  });
}

it("preserves all three usage profiles, including a discoverable metric without observed use", () => {
  expect(recent.lastUse).toEqual({ publicationId: recent.publication.id, date: "2026-12-15" });
  expect(previous.lastUse?.publicationId).toBe("previous-v1");
  expect(previous.lastUse?.publicationId).not.toBe(previous.publication.id);
  expect(unobserved.lastUse).toBeNull();
  expect(discover("Quantidade líquida", [unobserved])[0]?.publicationId).toBe("unobserved-v2");
  for (const { metric, training, publication, source } of [recent, previous, unobserved]) {
    expect(publication.package.sourceId).toBe(source.id);
    expect(publication.package.training).toEqual(training);
    expect(metric.grain).toEqual([{ table: "orders", column: "id" }]);
    expect(metric.filters).toContain("Excluir cancelamentos");
    expect(metric.reconciliation).toMatch(/uma vez/);
  }
});

it("keeps incompatible definitions of the same local metric distinct by publication and source", () => {
  expect(recent.metric.id).toBe(previous.metric.id);
  expect(recent.metric.name).toBe(previous.metric.name);
  expect(recent.metric.unit).toBe(previous.metric.unit);
  expect(recent.metric.timePolicy).not.toBe(previous.metric.timePolicy);
  expect(recent.metric.negativePolicy).not.toBe(previous.metric.negativePolicy);
  expect(recent.source.id).not.toBe(previous.source.id);
  const visible = [recent, previous];
  expect(discover("Faturamento líquido", visible)).toEqual(
    visible.map(({ publication }) => ({
      publicationId: publication.id,
      origin: { kind: "privado", hash: publication.hash, publicationId: publication.id },
      terms: ["faturamento", "liquido"],
    })),
  );
});

it("separates a restricted slice, vocabulary miss, absent definition and lack of usage", () => {
  const catalog = [recent, previous, unobserved];
  const q = "Faturamento líquido";
  expect(discover(q, [recent]).map((r) => r.publicationId)).toEqual(["recent-v2"]);
  expect(discover(q, [recent, previous])).toHaveLength(2);
  expect(discover("Quanto entrou?", [recent])).toEqual([]);
  expect(discover("Faturamento", [recent])).toHaveLength(1);
  expect(catalog.some((entry) => entry.metric.id === "gross_margin")).toBe(false);
  expect(discover("Margem", catalog)).toEqual([]);
  expect(discover("Quantidade", catalog).map((r) => r.publicationId)).toEqual(["unobserved-v2"]);
});
