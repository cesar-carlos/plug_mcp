import { z } from "zod";
import type { EditorialDiscovery } from "../../domain/persona-v2/knowledge-context.js";
import {
  canonicalJson,
  type CatalogPublication,
  type QueryPackage,
} from "../../domain/persona-v2/catalog.js";
import {
  KNOWLEDGE_SEARCH_MAX_RESULTS,
  KNOWLEDGE_SEARCH_MAX_TERMS,
} from "../../domain/persona-v2/knowledge-context.js";
import { PersonaV2Error, type Source } from "../../domain/persona-v2/model.js";
import type { PersonaServices, PersonaTransaction } from "../../domain/ports/persona-v2.port.js";
import { normalizeKnowledgeText, publicationKnowledgeDocuments } from "./knowledge-documents.js";
import { rankKnowledge } from "./knowledge-ranking.js";
import { knowledgeSearchTerms } from "./knowledge-search.js";
import { sourceFingerprint, queryTrainingSchema, type QueryTraining } from "./query-training.js";
import { sharedQueryKnowledgeCurrent } from "./shared-query-adoption.js";

export const discoveryInput = z.strictObject({
  question: z.string().trim().min(1).max(2000),
  expectedRevision: z.number().int().positive(),
  expectedPublicationId: z.uuid().nullable(),
});

async function current(
  tx: PersonaTransaction,
  services: Pick<PersonaServices, "crypto">,
  ownerId: string,
  source: Source,
  publication: CatalogPublication<QueryPackage>,
) {
  const pkg = publication.package;
  return (
    source.active &&
    source.personaId === publication.personaId &&
    source.id === pkg.sourceId &&
    !publication.suspendedAt &&
    publication.sourceVersion === source.authorizationVersion &&
    publication.sourceFingerprint === sourceFingerprint(source, services.crypto) &&
    publication.hash === services.crypto.sha256Hex(canonicalJson(pkg)) &&
    sharedQueryKnowledgeCurrent(tx, ownerId, pkg)
  );
}

/** Owner session only. Never materialize editorial content in the published index. */
export async function editorialDiscovery(
  tx: PersonaTransaction,
  services: PersonaServices,
  ownerId: string,
  source: Source,
  slug: string,
  question: string,
  publication: CatalogPublication<QueryPackage>,
  draft: boolean,
): Promise<EditorialDiscovery> {
  const pkg = publication.package;
  const ref = pkg.sharedKnowledge;
  if (!(await current(tx, services, ownerId, source, publication))) {
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Versão indisponível para comparação.");
  }
  const base = ref && (await tx.knowledge?.publication(ref.catalogId, ref.publicationId));
  if (
    ref &&
    (!base ||
      base.suspendedAt ||
      services.crypto.sha256Hex(canonicalJson(base.content)) !== ref.publicationHash)
  )
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Estrutura indisponível para comparação.");
  const terms = knowledgeSearchTerms(question, KNOWLEDGE_SEARCH_MAX_TERMS);
  const text = normalizeKnowledgeText(
    [slug, pkg.name, pkg.purpose, source.name, source.purpose].join(" "),
  );
  const { matchedTerms, itemMatches } = rankKnowledge(
    terms,
    text,
    publicationKnowledgeDocuments(publication, base?.content),
  );
  return {
    revision: publication.revision,
    source: source.name,
    name: pkg.name,
    purpose: pkg.purpose,
    matchedTerms,
    items: itemMatches
      .slice(0, KNOWLEDGE_SEARCH_MAX_RESULTS)
      .map(({ kind, label, matchedTerms, origin }) => ({
        kind,
        label,
        matchedTerms,
        origin: draft && origin.kind === "privado" ? "rascunho" : origin.kind,
      })),
    complete: itemMatches.length <= KNOWLEDGE_SEARCH_MAX_RESULTS,
  };
}

const indicatorsInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  expectedPublication: z
    .strictObject({
      skillId: z.uuid(),
      id: z.uuid(),
      hash: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
});

export interface EditorialIndicators {
  revision: number;
  sourceId: string;
  dialect: Source["dialect"];
  publications: {
    skillId: string;
    id: string;
    hash: string;
    revision: number;
    sourceId: string;
    dialect: Source["dialect"];
    sourceName: string;
    name: string;
    metrics: NonNullable<QueryTraining["semantics"]>["metrics"];
  }[];
}

export async function editorialIndicators(
  tx: PersonaTransaction,
  services: Pick<PersonaServices, "crypto">,
  ownerId: string,
  personaId: string,
  skillId: string,
  raw: unknown,
): Promise<EditorialIndicators> {
  const { expectedRevision, expectedPublication: expected } = indicatorsInput.parse(raw);
  const target = await tx.catalog.find(personaId, skillId);
  if (target?.kind !== "consulta")
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Treinamento indisponível.");
  if (target.revision !== expectedRevision)
    throw new PersonaV2Error("OPERATION_CONFLICT", "Recarregue o treinamento.");
  const sources = new Map((await tx.listSources(personaId)).map((s) => [s.id, s]));
  const destination = sources.get(queryTrainingSchema.parse(target.training).sourceId);
  if (!destination?.active)
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Base de destino indisponível.");
  const publications: EditorialIndicators["publications"] = [];
  const drafts = expected
    ? [await tx.catalog.find(personaId, expected.skillId)]
    : await tx.catalog.list(personaId);
  for (const draft of drafts) {
    if (draft?.kind !== "consulta" || !draft.activePublicationId) continue;
    const version = await tx.catalog.publication(personaId, draft.activePublicationId);
    if (version?.skillId !== draft.id || version.package.format !== "persona-query-v2") continue;
    const pkg = version.package;
    const source = sources.get(pkg.sourceId);
    if (!source || !(await current(tx, services, ownerId, source, { ...version, package: pkg })))
      continue;
    if (
      expected &&
      (version.id !== expected.id ||
        version.hash !== expected.hash ||
        source.id !== destination.id ||
        source.dialect !== destination.dialect)
    )
      continue;
    const { id, hash, revision } = version;
    publications.push({
      id,
      hash,
      revision,
      skillId: draft.id,
      sourceId: source.id,
      dialect: source.dialect,
      sourceName: source.name,
      name: pkg.name,
      metrics: queryTrainingSchema.parse(pkg.training).semantics?.metrics ?? [],
    });
  }
  if (expected && publications.length !== 1)
    throw new PersonaV2Error(
      "OPERATION_CONFLICT",
      "Confira a origem, a versão e o dialeto do indicador.",
    );
  return {
    revision: target.revision,
    sourceId: destination.id,
    dialect: destination.dialect,
    publications,
  };
}
