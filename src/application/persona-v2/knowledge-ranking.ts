import type { KnowledgeDocument } from "../../domain/persona-v2/knowledge-context.js";
import { isKnowledgeAcronym, knowledgeWords, matchingKnowledgeTerms } from "./knowledge-search.js";

type ItemMatch = Omit<KnowledgeDocument, "text"> & { matchedTerms: string[] };
interface KnowledgeRanking {
  matchedTerms: string[];
  itemMatches: ItemMatch[];
  relevance: number;
}

function commercial(document: KnowledgeDocument): boolean {
  return (
    document.kind === "skill" ||
    (document.kind === "rule" &&
      (document.id === "rule:semantic-synonyms" || document.id.startsWith("rule:metric:")))
  );
}

/** Rank already authorized, normalized documents. Compare relevance only within one question. */
export function rankKnowledge(
  terms: readonly string[],
  text: string,
  documents: readonly KnowledgeDocument[],
): KnowledgeRanking {
  const query = [...new Set(terms)];
  if (!query.length) {
    return { matchedTerms: [], itemMatches: [], relevance: 0 };
  }
  const phrase = query.length > 1 ? ` ${query.join(" ")} ` : undefined;
  const hasAcronyms = query.some(isKnowledgeAcronym);
  const matched = new Set<string>();
  const whole = new Set<string>();
  const emphasized = new Set<string>();
  let hasPhrase = false;
  const items: { match: ItemMatch; rank: number }[] = [];

  // Lexicographic order. Even all weaker matches combined cannot outweigh one
  // more whole term. Repetition across documents never adds to a dimension.
  const base = query.length + 1;
  function score(total: number, exact: number, adjacent: boolean, priority: number): number {
    return ((exact * 2 + Number(adjacent)) * base + priority) * base + (total - exact);
  }

  function consider(content: string, document?: KnowledgeDocument): void {
    // Acronyms require whole words even to qualify. Other queries can skip
    // tokenization entirely when there is no substring match.
    const tokens = hasAcronyms ? knowledgeWords(content) : undefined;
    const wordsForAcronyms = tokens && new Set(tokens);
    const matchedTerms = matchingKnowledgeTerms(content, query, wordsForAcronyms);
    if (!matchedTerms.length) {
      return;
    }
    const words = tokens ?? knowledgeWords(content);
    const vocabulary = wordsForAcronyms ?? new Set(words);
    const priority = document && commercial(document);
    let exact = 0;
    for (const term of matchedTerms) {
      matched.add(term);
      if (vocabulary.has(term)) {
        exact++;
        whole.add(term);
        if (priority) {
          emphasized.add(term);
        }
      }
    }
    if (!document) {
      // The summary concatenates distinct fields, sometimes across sources.
      // It contributes terms, but cannot establish a phrase.
      return;
    }
    const adjacent =
      phrase !== undefined && exact === query.length && ` ${words.join(" ")} `.includes(phrase);
    hasPhrase ||= adjacent;
    const { text: _text, ...item } = document;
    items.push({
      match: { ...item, matchedTerms },
      rank: score(matchedTerms.length, exact, adjacent, priority ? exact : 0),
    });
  }

  consider(text);
  for (const document of documents) {
    consider(document.text, document);
  }
  items.sort(
    (a, b) => b.rank - a.rank || (a.match.id < b.match.id ? -1 : a.match.id > b.match.id ? 1 : 0),
  );
  return {
    matchedTerms: query.filter((term) => matched.has(term)),
    itemMatches: items.map((item) => item.match),
    relevance: score(matched.size, whole.size, hasPhrase, emphasized.size),
  };
}
