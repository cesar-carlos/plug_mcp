import { NodeCryptoAdapter } from "../../src/infrastructure/crypto/node-crypto.adapter.js";
import { canonicalJson, type CatalogPublication } from "../../src/domain/persona-v2/catalog.js";
import {
  compileQueryTraining,
  queryTrainingSchema,
  type QueryTraining,
} from "../../src/application/persona-v2/query-training.js";
import { queryTraining, trainingSource } from "../helpers/persona-v2-training.js";

/** IA04. Independent synthetic catalog. Neither historical use nor similarity grants access. */
export const indicatorCrypto = new NodeCryptoAdapter("c".repeat(64));
const management = {
  ...trainingSource,
  id: "66666666-6666-4666-8666-666666666666",
  physicalSourceId: "77777777-7777-4777-8777-777777777777",
  identityHash: "e".repeat(64),
  database: "synthetic_management",
  name: "Gestão sintética Sul",
};

type Profile = "recent" | "previous" | "unobserved";
interface IndicatorProfile {
  source: typeof trainingSource;
  publication: CatalogPublication;
  training: QueryTraining;
  metric: NonNullable<QueryTraining["semantics"]>["metrics"][number];
  lastUse: { publicationId: string; date: string } | null;
}

export function indicatorProfile(profile: Profile): IndicatorProfile {
  const posted = profile === "previous";
  const quantity = profile === "unobserved";
  const source = posted ? management : trainingSource;
  const base = queryTraining(source.id);
  const measure = quantity ? "units" : "amount";
  const date = posted ? "posted_on" : "issued_on";
  const name = quantity ? "Quantidade líquida" : "Faturamento líquido";
  const definition = quantity
    ? "Unidades assinadas dos itens consolidadas por NF"
    : "Valor de cabeçalho após desconto e com impostos";
  const negativePolicy = posted ? "Excluir devoluções e conciliá-las à parte" : "Abater devoluções";
  const metric = {
    id: quantity ? "net_units" : "net_sales",
    name,
    definition,
    aggregation: "sum" as const,
    inputs: [{ table: "orders", column: measure }],
    grain: [{ table: "orders", column: "id" }],
    unit: quantity ? "UN" : "BRL",
    timePolicy: (posted ? "Contabilização" : "Emissão") + " em [início, fim)",
    filters: ["Excluir cancelamentos", ...(posted ? ["Somente vendas"] : [])],
    nullPolicy: quantity ? "Contar unidades mesmo sem preço" : "Ignorar preços ausentes",
    negativePolicy,
    reconciliation: quantity
      ? "Somar quantidade de cada item uma vez"
      : "Somar uma vez cada NF e conferir o bruto menos descontos mais impostos",
  };
  const training = queryTrainingSchema.parse({
    ...base,
    purpose: name,
    sqlModel: `SELECT SUM(p.${measure}) AS total FROM orders p WHERE p.${date} >= :start AND p.${date} < :end AND p.state = :state${posted ? " AND p.kind = :kind" : ""}`,
    parameters: [
      { name: "start", type: "date", required: true, meaning: "Início inclusivo" },
      { name: "end", type: "date", required: true, meaning: "Fim exclusivo" },
      { name: "state", type: "string", required: true, meaning: "Situação confirmada" },
      ...(posted ? [{ name: "kind", type: "string", required: true, meaning: "Venda" }] : []),
    ],
    columns: [
      ...base.columns,
      ...Object.entries({
        issued_on: "Data de emissão",
        posted_on: "Data de contabilização",
        state: "Situação do pedido",
        kind: "Venda ou devolução",
        units: "Quantidade de unidades",
      }).map(([column, meaning]) => ({
        table: "orders",
        name: column,
        meaning,
        classification: "livre",
      })),
    ],
    semantics: {
      version: 1,
      synonyms: [quantity ? "unidades" : "receita líquida"],
      metrics: [metric],
    },
    rules: [definition, negativePolicy, metric.unit],
  });
  const pkg = compileQueryTraining(training, source, indicatorCrypto);
  const publication: CatalogPublication = {
    id: profile + "-v2",
    revision: 2,
    skillId: profile,
    personaId: source.personaId,
    hash: indicatorCrypto.sha256Hex(canonicalJson(pkg)),
    package: pkg,
    sourceFingerprint: pkg.sourceFingerprint,
    sourceVersion: source.authorizationVersion,
    suspendedAt: null,
  };
  return {
    source,
    publication,
    training,
    metric: training.semantics!.metrics[0]!,
    lastUse: posted
      ? { publicationId: "previous-v1", date: "2026-11-01" }
      : quantity
        ? null
        : { publicationId: publication.id, date: "2026-12-15" },
  };
}
