import { expect, it } from "vitest";
import { normalizeKnowledgeText } from "../../../src/application/persona-v2/knowledge-documents.js";
import {
  isWholeKnowledgeTerm,
  isKnowledgeAcronym,
  knowledgeSearchTerms,
  knowledgeWords,
  matchingKnowledgeTerms,
} from "../../../src/application/persona-v2/knowledge-search.js";

it("não recupera uma venda só pelo 'dos' de outra pergunta nem por fragmentos como 'pedidos'", () => {
  const terms = knowledgeSearchTerms("Astronomia dos planetas", 64);
  expect(matchingKnowledgeTerms("preco dos itens da venda e pedidos", terms)).toEqual([]);
  expect(terms).toEqual(["astronomia", "planetas"]);
  expect(knowledgeSearchTerms("Preço dos itens das NF nas vendas nos pedidos por UF", 64)).toEqual([
    "preco",
    "itens",
    "nf",
    "vendas",
    "pedidos",
    "uf",
  ]);
  expect(knowledgeSearchTerms("Sem desconto, não pago", 64)).toEqual([
    "sem",
    "desconto",
    "nao",
    "pago",
  ]);
});

it("preserves commercial acronyms and removes generic question terms before scoring", () => {
  expect(knowledgeSearchTerms("NF", 64)).toEqual(["nf"]);
  expect(knowledgeSearchTerms("Vendas por UF", 64)).toEqual(["vendas", "uf"]);
  expect(knowledgeSearchTerms("Quais NF por U.F.? Quanto entrou no caixa?", 64)).toEqual([
    "nf",
    "uf",
    "entrou",
    "caixa",
  ]);
  expect(knowledgeSearchTerms("A, é, o, AO, se, ou, em, nº, da, de, OS, XZ, 99", 64)).toEqual([]);
  expect(knowledgeSearchTerms("Qual? Quantas? QUANTO? Quanta? Quantos?", 64)).toEqual([]);
});

it("recognizes dotted acronyms and normalizes duplicate accents without splitting longer words", () => {
  expect(knowledgeSearchTerms("N.F. (NF-e) n.f U.F. / UF; CÓDIGO, co\u0301digo!", 64)).toEqual([
    "nf",
    "uf",
    "codigo",
  ]);
  expect(knowledgeSearchTerms("N.Fiscal U.Federal", 64)).toEqual(["fiscal", "federal"]);
  const document = normalizeKnowledgeText("Vendas por U.F. e vendas por UF");
  expect(knowledgeWords(document)).toEqual(["vendas", "uf", "vendas", "uf"]);
  expect(knowledgeSearchTerms(document, 64)).toEqual(["vendas", "uf"]);
});

it("caps distinct terms at 64 and honors a tighter caller limit after filtering and deduplication", () => {
  const terms = Array.from({ length: 100 }, (_, i) => "termo" + i);
  const long = ["por", "qual", ...terms.flatMap((term) => [term, term])].join(" ");
  expect(knowledgeSearchTerms(long, 100)).toEqual(terms.slice(0, 64));
  expect(knowledgeSearchTerms(long, 2)).toEqual(terms.slice(0, 2));
  expect(knowledgeSearchTerms(long, 0)).toEqual([]);
});

it("requires whole acronym boundaries in labels and identifiers, including Unicode letters and numbers", () => {
  const query = ["nf", "uf"];
  for (const text of [
    "inflação",
    "búfalo",
    "αnf ufβ",
    "nfe uf1",
    "info",
    "2nf",
    "n.fiscal u.federal",
  ]) {
    expect(matchingKnowledgeTerms(normalizeKnowledgeText(text), query)).toEqual([]);
  }
  for (const text of ["NF,UF", "db.NF_NUMERO/ID_UF", "[N.F.] por (U.F.)", "NF-e por UF"]) {
    const normalized = normalizeKnowledgeText(text);
    expect(matchingKnowledgeTerms(normalized, query)).toEqual(query);
    expect(query.every((term) => isWholeKnowledgeTerm(normalized, term))).toBe(true);
  }
});

it("reuses the same normalized words for ranking and matching without losing physical fragments", () => {
  const query = knowledgeSearchTerms("UF, NF e venda", 64);
  expect(query.filter(isKnowledgeAcronym)).toEqual(["uf", "nf"]);
  const label = normalizeKnowledgeText("N.F. de revenda com búfalo");
  const words = new Set(knowledgeWords(label));
  expect(matchingKnowledgeTerms(label, query, words)).toEqual(["nf", "venda"]);
  expect(matchingKnowledgeTerms(label, query, words)).toEqual(matchingKnowledgeTerms(label, query));
});

it("distinguishes exact words from weaker fragments without dropping identifier matches", () => {
  expect(isWholeKnowledgeTerm("venda mensal", "venda")).toBe(true);
  expect(isWholeKnowledgeTerm("revenda mensal", "venda")).toBe(false);
  expect(isWholeKnowledgeTerm("dbo.venda_cliente", "venda")).toBe(true);
  expect(matchingKnowledgeTerms("dbo.revendamensal", ["venda", "mensal", "uf"])).toEqual([
    "venda",
    "mensal",
  ]);
});
