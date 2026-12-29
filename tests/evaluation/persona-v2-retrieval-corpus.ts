import { PersonaConsumerCatalog } from "../../src/application/persona-v2/consumer-catalog.js";
import { compileQueryTraining } from "../../src/application/persona-v2/query-training.js";
import { canonicalJson } from "../../src/domain/persona-v2/catalog.js";
import type {
  PersonaServices,
  PersonaTransaction,
} from "../../src/domain/ports/persona-v2.port.js";
import { NodeCryptoAdapter } from "../../src/infrastructure/crypto/node-crypto.adapter.js";
import { queryTraining, trainingSource } from "../helpers/persona-v2-training.js";

const entries: [string, string, string[]?, number?][] = [
  ["nota", "NF emitida", ["nota fiscal"]],
  ["canal", "Vendas por canal"],
  ["equipe", "Vendas por vendedor"],
  ["loja", "Vendas por unidade"],
  ["zona", "Vendas por UF", ["estado"]],
  ["atacado", "Revenda mensal"],
  ["varejo", "Venda mensal"],
  ["credito", "Recebimentos liquidados", ["entrou no caixa"]],
  ["liquida", "Margem líquida"],
  ["bruta", "Margem bruta"],
  ["frota", "Frete por destino", [], 1],
  ["fornecedor", "Cadastro de produtor", [], 1],
  ["saldo", "Posição física", ["estoque disponível"]],
  ...Array.from({ length: 22 }, (_, i): [string, string] => [
    "grupo-" + String(i).padStart(2, "0"),
    "Inventário regional",
  ]),
];
export const retrievalSplit = {
  adjustment: [
    ["NF", "nota"],
    ["Vendas por UF", "zona"],
    ["Venda", "varejo"],
    ["Quanto entrou no caixa?", "credito"],
  ],
  reserved: [
    ["nf emitida", "nota"],
    ["UF vendas", "zona"],
    ["venda mensal", "varejo"],
    ["estoque disponivel", "saldo"],
    ["Frete cooperativa", "frota"],
    ["nota fiscal", "nota"],
  ],
  ambiguous: [
    ["Margem", ["bruta", "liquida"]],
    ["Cooperativa", ["fornecedor", "frota"]],
  ],
  absent: ["safira", "quasar", "tributável"],
} as const;

interface Ranking {
  complete: boolean;
  matches: {
    slug: string;
    score: number;
    relevance?: number;
    matchedTerms: string[];
    items: unknown[];
  }[];
}

/** Stub persistence, exercise production compilation, authorization, indexing and selection. */
export function retrievalFixture(withHidden = true) {
  const crypto = new NodeCryptoAdapter("b".repeat(64));
  const sources = [
    trainingSource,
    {
      ...trainingSource,
      id: "66666666-6666-4666-8666-666666666666",
      name: "Cooperativa",
      physicalSourceId: "77777777-7777-4777-8777-777777777777",
    },
  ];
  const identity = {
    personaId: trainingSource.personaId,
    personaVersion: 1,
    tokenId: "fixture",
    tokenVersion: 1,
  };
  const corpus = entries.slice();
  if (withHidden) corpus.push(["externa", "Safira restrita vendas por UF"]);
  const rows = corpus.map(([slug, purpose, synonyms = [], index = 0]) => {
    const source = sources[index]!;
    const pkg = compileQueryTraining(
      { ...queryTraining(source.id), purpose, semantics: { version: 1, synonyms, metrics: [] } },
      source,
      crypto,
    );
    return {
      id: "pub-" + slug,
      skillId: slug,
      personaId: identity.personaId,
      revision: 1,
      package: pkg,
      hash: crypto.sha256Hex(canonicalJson(pkg)),
      sourceVersion: 1,
      sourceFingerprint: pkg.sourceFingerprint,
      suspendedAt: null,
    };
  });
  const state = {
    persona: { id: identity.personaId, ownerId: "owner", authorizationVersion: 1, active: true },
    token: {
      id: identity.tokenId,
      personaId: identity.personaId,
      authorizationVersion: 1,
      revokedAt: null,
      expiresAt: null,
      permissions: {
        sourceIds: sources.map((s) => s.id),
        externalOperationIds: [],
        administrative: [],
        skills: rows
          .filter((r) => r.skillId !== "externa")
          .map((p) => ({
            skillId: p.skillId,
            capabilities: p.package.requiredCapabilities,
            effects: ["select"],
            requireHumanApproval: false,
          })),
      },
    },
    sources,
  };
  const indexed = new Map<string, unknown>();
  const tx = {
    authorization: async () => state,
    catalog: {
      list: async () =>
        rows.map((p) => ({
          id: p.skillId,
          slug: p.skillId,
          kind: "consulta",
          activePublicationId: p.id,
        })),
      publications: async (_persona: string, ids: string[]) =>
        new Map(rows.filter((p) => ids.includes(p.id)).map((p) => [p.id, p])),
    },
    knowledgeIndex: {
      get: async (_persona: string, id: string) => indexed.get(id),
      save: async (_persona: string, id: string, _hash: string, data: unknown) => {
        indexed.set(id, data);
      },
    },
  } as unknown as PersonaTransaction;
  const catalog = new PersonaConsumerCatalog({
    crypto,
    now: () => new Date("2026-11-17T00:00:00Z"),
    repository: {
      transaction: async (_locks: unknown, action: (t: PersonaTransaction) => Promise<unknown>) =>
        action(tx),
    },
  } as unknown as PersonaServices);
  return { search: (q: string) => catalog.search(identity, q) as Promise<Ranking>, indexed };
}

export async function measureRetrieval(search: (q: string) => Promise<Ranking>) {
  async function singles(cases: readonly (readonly [string, string])[]) {
    const ranks: number[] = [];
    let topTies = 0;
    for (const [question, expected] of cases) {
      const { matches } = await search(question);
      ranks.push(matches.findIndex((m) => m.slug === expected) + 1);
      const [first, second] = matches;
      if (
        first &&
        second &&
        (first.relevance ?? first.score) === (second.relevance ?? second.score)
      )
        topTies++;
    }
    return {
      ranks,
      topTies,
      recallAt3: ranks.filter((rank) => rank > 0 && rank <= 3).length / ranks.length,
      mrr: ranks.reduce((s, rank) => s + (rank ? 1 / rank : 0), 0) / ranks.length,
    };
  }
  const adjustment = await singles(retrievalSplit.adjustment);
  const reserved = await singles(retrievalSplit.reserved);
  const negatives = [];
  for (const question of retrievalSplit.absent)
    negatives.push((await search(question)).matches.length);
  return { adjustment, reserved, negatives, falsePositives: negatives.filter((n) => n > 0).length };
}
