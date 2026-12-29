import { KNOWLEDGE_SEARCH_MAX_TERMS } from "../../domain/persona-v2/knowledge-context.js";
import { normalizeKnowledgeText } from "./knowledge-documents.js";

const acronyms = new Set(["nf", "uf"]);
const genericWords = new Set([
  "por",
  "qual",
  "quais",
  "quanto",
  "quanta",
  "quantos",
  "quantas",
  // Article contractions must not match unrelated words such as "pedidos".
  "dos",
  "das",
  "nos",
  "nas",
  "aos",
  "pelo",
  "pela",
  "pelos",
  "pelas",
]);

export function isKnowledgeAcronym(term: string): boolean {
  return acronyms.has(term);
}

/** Normalized text in, searchable words in original order out. Preserve repeats for phrase ranking. */
export function knowledgeWords(text: string): string[] {
  const joined = text.includes(".")
    ? text.replace(/(?<![\p{L}\p{N}])([nu])\.\s*f(?![\p{L}\p{N}])/gu, "$1f")
    : text;
  return (joined.match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (word) => isKnowledgeAcronym(word) || (word.length > 2 && !genericWords.has(word)),
  );
}

/** Lexical only. Callers must authorize publications before supplying their documents. */
export function knowledgeSearchTerms(question: string, maxTerms: number): string[] {
  const limit = Math.max(0, Math.min(maxTerms, KNOWLEDGE_SEARCH_MAX_TERMS));
  return [...new Set(knowledgeWords(normalizeKnowledgeText(question)))].slice(0, limit);
}

export function isWholeKnowledgeTerm(text: string, term: string): boolean {
  return knowledgeWords(text).includes(term);
}

/** Keep fragment matches for physical identifiers, but never for the short acronyms. */
export function matchingKnowledgeTerms(
  content: string,
  terms: readonly string[],
  wholeWords?: ReadonlySet<string>,
): string[] {
  return terms.filter((term) =>
    isKnowledgeAcronym(term)
      ? (wholeWords?.has(term) ?? isWholeKnowledgeTerm(content, term))
      : content.includes(term),
  );
}
