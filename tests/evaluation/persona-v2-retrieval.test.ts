import { expect, it } from "vitest";
import {
  measureRetrieval,
  retrievalFixture,
  retrievalSplit,
} from "./persona-v2-retrieval-corpus.js";
import {
  knowledgeSearchTerms,
  matchingKnowledgeTerms,
} from "../../src/application/persona-v2/knowledge-search.js";
import { publicationKnowledgeDocuments } from "../../src/application/persona-v2/knowledge-documents.js";
import { compileQueryTraining } from "../../src/application/persona-v2/query-training.js";
import { NodeCryptoAdapter } from "../../src/infrastructure/crypto/node-crypto.adapter.js";
import { queryTraining, trainingSource } from "../helpers/persona-v2-training.js";
import type { CatalogPublication } from "../../src/domain/persona-v2/catalog.js";

it("measures lexical recall and first-match rank on a synthetic commercial vocabulary", () => {
  const crypto = new NodeCryptoAdapter("a".repeat(64));
  const corpus = [
    {
      id: "net",
      purpose: "Indicador líquido",
      synonyms: ["receita", "faturamento", "vendas líquidas"],
    },
    {
      id: "stock",
      purpose: "Posição física",
      synonyms: ["estoque", "saldo físico", "mercadoria disponível"],
    },
    {
      id: "returns",
      purpose: "Reversões",
      synonyms: ["devoluções", "estornos", "mercadoria devolvida"],
    },
  ].map((item) => {
    const pkg = compileQueryTraining(
      {
        ...queryTraining(),
        purpose: item.purpose,
        semantics: { version: 1, synonyms: item.synonyms, metrics: [] },
      },
      trainingSource,
      crypto,
    );
    const publication: CatalogPublication = {
      id: item.id,
      personaId: trainingSource.personaId,
      skillId: item.id,
      revision: 1,
      package: pkg,
      hash: item.id,
      sourceVersion: 1,
      sourceFingerprint: pkg.sourceFingerprint,
      suspendedAt: null,
    };
    return { id: item.id, documents: publicationKnowledgeDocuments(publication) };
  });
  const cases = [
    ["Qual a receita?", "net"],
    ["VENDAS LÍQUIDAS", "net"],
    ["faturamento", "net"],
    ["saldo físico", "stock"],
    ["estoque disponível", "stock"],
    ["devolucoes", "returns"],
  ];
  const ranks = cases.map(([question, expected]) => {
    const terms = knowledgeSearchTerms(question!, 20);
    const ranked = corpus
      .map((item) => ({
        id: item.id,
        score: new Set(item.documents.flatMap((doc) => matchingKnowledgeTerms(doc.text, terms)))
          .size,
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return ranked.findIndex((item) => item.id === expected) + 1;
  });
  const recallAt3 = ranks.filter((rank) => rank > 0 && rank <= 3).length / ranks.length;
  const reciprocalRank =
    ranks.reduce((sum, rank) => sum + (rank > 0 ? 1 / rank : 0), 0) / ranks.length;
  expect(recallAt3).toBe(1);
  expect(reciprocalRank).toBe(1);
  const unknown = knowledgeSearchTerms("lucro tributável", 20);
  expect(
    corpus.every((item) =>
      item.documents.every((doc) => matchingKnowledgeTerms(doc.text, unknown).length === 0),
    ),
  ).toBe(true);
  // Ambiguity stays visible; retrieval must not silently choose an execution source.
  const ambiguous = knowledgeSearchTerms("mercadoria", 20);
  expect(
    corpus
      .filter((item) =>
        item.documents.some((doc) => matchingKnowledgeTerms(doc.text, ambiguous).length),
      )
      .map((item) => item.id),
  ).toEqual(["stock", "returns"]);
});

it("preserves reviewed acronyms and avoids using a generic preposition to resolve ambiguity", () => {
  expect(knowledgeSearchTerms("NF", 64)).toEqual(["nf"]);
  const terms = knowledgeSearchTerms("Vendas por UF", 64);
  expect(terms).toEqual(["vendas", "uf"]);
  expect(matchingKnowledgeTerms("vendas por vendedor", terms)).toEqual(["vendas"]);
  expect(matchingKnowledgeTerms("vendas por uf", terms)).toEqual(["vendas", "uf"]);
  expect(matchingKnowledgeTerms("revenda mensal", ["venda"])).toEqual(["venda"]);
  expect(
    matchingKnowledgeTerms(
      "recebimentos liquidados",
      knowledgeSearchTerms("Quanto entrou no caixa?", 64),
    ),
  ).toEqual([]);
});

it("compares actual catalog results with the fixed IA02a baseline, cold and warm", async () => {
  const fixture = retrievalFixture();
  const reference = {
    adjustment: { ranks: [0, 4, 5, 1], topTies: 2, recallAt3: 1 / 4, mrr: 0.3625 },
    reserved: { ranks: [1, 4, 2, 1, 1, 1], topTies: 2, recallAt3: 5 / 6, mrr: 4.75 / 6 },
    negatives: [0, 0, 0],
    falsePositives: 0,
  };
  const measured = await measureRetrieval(fixture.search);
  expect(measured.adjustment.ranks).toEqual([1, 1, 1, 1]);
  for (const split of ["adjustment", "reserved"] as const) {
    expect(measured[split].recallAt3).toBeGreaterThanOrEqual(reference[split].recallAt3);
    expect(measured[split].mrr).toBeGreaterThanOrEqual(reference[split].mrr);
    expect(measured[split].topTies).toBeLessThan(reference[split].topTies);
    for (const [i, old] of reference[split].ranks.entries()) {
      const rank = measured[split].ranks[i]!;
      expect(rank).toBeGreaterThan(0);
      if (old > 0) expect(rank).toBeLessThanOrEqual(old);
    }
  }
  expect(measured.negatives).toEqual(reference.negatives);
  expect(measured.falsePositives).toBe(reference.falsePositives);
  expect(fixture.indexed.size).toBe(35);
  expect(fixture.indexed.has("pub-externa")).toBe(false);
  expect(await measureRetrieval(fixture.search)).toEqual(measured);
  expect(await measureRetrieval(retrievalFixture(false).search)).toEqual(measured);
});

it("keeps legitimate alternatives, source-only matches and truncated inventories separate", async () => {
  const { search } = retrievalFixture();
  for (const [question, targets] of retrievalSplit.ambiguous) {
    const { matches, complete } = await search(question);
    expect(complete).toBe(true);
    expect(matches.map((m) => m.slug).sort()).toEqual(targets);
    if (question === "Cooperativa") expect(matches.every((m) => m.items.length === 0)).toBe(true);
  }
  const { matches, complete } = await search("inventário");
  expect(complete).toBe(false);
  expect(matches.map((m) => m.slug)).toEqual(
    Array.from({ length: 20 }, (_, i) => "grupo-" + String(i).padStart(2, "0")),
  );
  const grouped = await search("Vendas por UF");
  expect(grouped.matches.map((m) => m.slug)).toEqual(["zona", "canal", "equipe", "loja"]);
  expect(grouped.complete).toBe(true);
  expect(grouped.matches[0]).toMatchObject({ score: 2, matchedTerms: ["vendas", "uf"] });
  const sale = await search("Venda");
  expect(sale.matches[0]?.slug).toBe("varejo");
  expect(sale.matches[0]!.relevance).toBeGreaterThan(sale.matches[1]!.relevance!);
  expect((await search("N.F.")).matches.map((m) => m.slug)).toEqual(["nota"]);
});
