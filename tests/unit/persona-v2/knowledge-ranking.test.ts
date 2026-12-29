import { expect, it } from "vitest";
import { normalizeKnowledgeText } from "../../../src/application/persona-v2/knowledge-documents.js";
import { rankKnowledge } from "../../../src/application/persona-v2/knowledge-ranking.js";
import { knowledgeSearchTerms } from "../../../src/application/persona-v2/knowledge-search.js";
import type { KnowledgeDocument } from "../../../src/domain/persona-v2/knowledge-context.js";

const origin = {
  kind: "privado" as const,
  publicationId: "66666666-6666-4666-8666-666666666666",
  hash: "a".repeat(64),
};
function document(
  id: string,
  text: string,
  kind: KnowledgeDocument["kind"] = "rule",
): KnowledgeDocument {
  return { id, kind, origin, label: id, text: normalizeKnowledgeText(text) };
}
function rank(question: string, docs: KnowledgeDocument[], summary = "") {
  return rankKnowledge(knowledgeSearchTerms(question, 64), normalizeKnowledgeText(summary), docs);
}

it("prioriza NF e o recorte exato de UF sem perder candidatas próximas", () => {
  const nf = document("skill", "N.F. emitida", "skill");
  expect(rank("NF", [nf]).matchedTerms).toEqual(["nf"]);
  expect(rank("NF", [document("rule:1", "informações fiscais")]).relevance).toBe(0);
  const byState = rank("Vendas por UF", [document("skill", "Vendas por U.F.", "skill")]);
  const bySeller = rank("Vendas por UF", [document("skill", "Vendas por vendedor", "skill")]);
  expect(byState.matchedTerms).toEqual(["vendas", "uf"]);
  expect(bySeller.matchedTerms).toEqual(["vendas"]);
  expect(byState.relevance).toBeGreaterThan(bySeller.relevance);
});

it("prefere palavra inteira a fragmentos mesmo com repetição no nome da skill", () => {
  const weak = document("skill", "Revenda revenda revendas", "skill");
  const exact = document("rule:2", "Venda concluída");
  const items = rank("Venda", [weak, exact]).itemMatches;
  expect(items.map((item) => item.id)).toEqual(["rule:2", "skill"]);
  expect(rank("Venda", [exact]).relevance).toBeGreaterThan(rank("Venda", [weak]).relevance);
  expect(rank("Venda", [weak, exact]).relevance).toBe(rank("Venda", [exact]).relevance);
});

it("identifica a frase inteira no mesmo item, sem juntá-la entre fontes ou documentos", () => {
  const phrase = document("rule:3", "Total de margem_líquida anual");
  const reverse = document("rule:2", "Líquida margem");
  const scattered = [document("rule:1", "Margem"), document("rule:4", "Líquida")];
  const result = rank("Margem líquida", [phrase]);
  const mixed = rank("Margem líquida", scattered, "Margem líquida");
  expect(result.relevance).toBeGreaterThan(mixed.relevance);
  expect(rank("Margem líquida", [reverse]).relevance).toBe(mixed.relevance);
  expect(rank("Margem líquida", [reverse, phrase]).itemMatches[0]?.id).toBe("rule:3");
});

it.each([
  document("skill", "Receita mensal", "skill"),
  document("rule:semantic-synonyms", "Receita mensal"),
  document("rule:metric:receita", "Receita mensal"),
])("dá prioridade a $id preservando proveniência e omitindo texto indexado", (item) => {
  const generic = document("table:billing", "Receita mensal", "table");
  const strongest = rank("Receita", [item]);
  expect(strongest.relevance).toBeGreaterThan(rank("Receita", [generic]).relevance);
  expect(rank("Receita", [generic, item]).itemMatches[0]).toEqual({
    id: item.id,
    kind: item.kind,
    label: item.label,
    origin,
    matchedTerms: ["receita"],
  });
});

it("só recupera o termo comercial depois da inclusão do sinônimo revisado", () => {
  const docs = [document("skill", "Recebimentos liquidados", "skill")];
  const question = "Quanto entrou no caixa?";
  expect(rank(question, docs)).toEqual({ matchedTerms: [], itemMatches: [], relevance: 0 });
  docs.push(document("rule:semantic-synonyms", "Entrou no caixa"));
  const found = rank(question, docs);
  expect(found.matchedTerms).toEqual(["entrou", "caixa"]);
  expect(found.itemMatches.map((item) => item.id)).toEqual(["rule:semantic-synonyms"]);
});

it("não usa frequência, ordem do catálogo ou outras perguntas para desfazer ambiguidades", () => {
  const gross = document("rule:metric:bruta", "Margem bruta");
  const net = document("rule:metric:liquida", "Margem líquida");
  const expected = rank("Margem", [gross]);
  expect(rank("Margem", [net]).relevance).toBe(expected.relevance);
  expect(rank("Margem", [gross, net], "Margem").relevance).toBe(expected.relevance);
  expect(rankKnowledge(["margem", "margem"], "", [net, gross])).toEqual(
    rank("Margem", [gross, net]),
  );
  expect(rank("Cooperativa", [], "Cooperativa")).toMatchObject({
    matchedTerms: ["cooperativa"],
    itemMatches: [],
  });
});

it("ordena antes do corte e contabiliza no máximo uma ocorrência por termo", () => {
  const rules = Array.from({ length: 25 }, (_, i) => document("rule:" + i, "Venda final"));
  const metric = document("rule:metric:vendas", "Venda final");
  const docs = [...rules, metric];
  const snapshot = structuredClone(docs);
  const result = rank("Venda final", docs);
  expect(docs).toEqual(snapshot);
  expect(result.itemMatches).toHaveLength(26);
  expect(result.itemMatches[0]?.id).toBe(metric.id);
  expect(result.relevance).toBe(rank("Venda final", [metric]).relevance);
  expect(rank("Venda final", docs.reverse())).toEqual(result);
  expect(rankKnowledge([], "venda", docs)).toEqual({
    matchedTerms: [],
    itemMatches: [],
    relevance: 0,
  });
});
