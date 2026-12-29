import { expect, it, vi } from "vitest";
import { PersonaCatalog } from "../../src/application/persona-v2/catalog.js";
import type { PersonaAdministration } from "../../src/application/persona-v2/administration.js";
import { compileQueryTraining } from "../../src/application/persona-v2/query-training.js";
import {
  assertQueryCaseCoverage,
  queryRequiresCases,
} from "../../src/application/persona-v2/query-test-policy.js";
import { caseRowsEqual } from "../../src/application/persona-v2/publication-case-values.js";
import { canonicalJson } from "../../src/domain/persona-v2/catalog.js";
import type {
  PersonaServices,
  PersonaTransaction,
} from "../../src/domain/ports/persona-v2.port.js";
import { queryPublicationCaseSchema } from "../../src/domain/persona-v2/publication-fixture.js";
import { personaBusinessSeed } from "./persona-v2-business-cases.js";
import { indicatorCrypto, indicatorProfile } from "./persona-v2-indicators.js";

// Independent ledger in integer cents. Each note reconciles to one header despite multiple items.
interface Entry {
  id: number;
  issued: string;
  posted: string;
  gross: number[] | null;
  discount: number;
  tax: number;
  units: number;
  cancelled?: true;
}
const ledger: Entry[] = [
  {
    id: 1,
    issued: "2026-01-05",
    posted: "2026-01-05",
    gross: [4000, 6000],
    discount: 175,
    tax: 1200,
    units: 5,
  },
  {
    id: 2,
    issued: "2026-01-10",
    posted: "2026-01-10",
    gross: [11000],
    discount: 325,
    tax: 350,
    units: 4,
  },
  {
    id: 3,
    issued: "2026-01-11",
    posted: "2026-01-11",
    gross: [-1000],
    discount: 0,
    tax: -25,
    units: -1,
  },
  { id: 4, issued: "2026-01-12", posted: "2026-01-12", gross: null, discount: 0, tax: 0, units: 1 },
  {
    id: 5,
    issued: "2025-12-31",
    posted: "2026-01-01",
    gross: [5000],
    discount: 0,
    tax: 0,
    units: 1,
  },
  {
    id: 6,
    issued: "2026-01-15",
    posted: "2026-01-15",
    gross: [8500],
    discount: 0,
    tax: 0,
    units: 1,
    cancelled: true,
  },
  {
    id: 7,
    issued: "2026-02-01",
    posted: "2026-02-01",
    gross: [7200],
    discount: 0,
    tax: 0,
    units: 1,
  },
];
const sum = (values: number[]) => values.reduce((acc, n) => acc + n, 0);
const cents = (order: Entry) =>
  order.gross === null ? null : sum(order.gross) - order.discount + order.tax;
const period = { start: "2026-01-01", end: "2026-02-01" };
const eligible = (date: "issued" | "posted") =>
  ledger.filter((r) => !r.cancelled && r[date] >= period.start && r[date] < period.end);
const issued = eligible("issued");
const posted = eligible("posted");
const salesOnly = (rows: Entry[]) => rows.filter((r) => r.units > 0);
const net = (rows: Entry[]) => sum(rows.flatMap((r) => cents(r) ?? []));
const decimal = (value: number) => (value / 100).toFixed(2);

const checks = [
  { profile: "recent", expected: "210.25", type: "decimal", unit: "BRL" },
  { profile: "previous", expected: "270.50", type: "decimal", unit: "BRL" },
  { profile: "unobserved", expected: "9", type: "integer", unit: "UN" },
] as const;

function publicationCase(check: (typeof checks)[number]) {
  return queryPublicationCaseSchema.parse({
    name: "IA04 Sul janeiro de 2026 " + check.profile,
    input: {
      params: {
        ...period,
        state: "confirmed",
        ...(check.profile === "previous" ? { kind: "sale" } : {}),
      },
      fixtures: [
        {
          table: "orders",
          rows: ledger.map((r) => ({
            id: { type: "integer", value: String(r.id) },
            amount:
              r.gross === null
                ? { type: "null", value: null }
                : { type: "decimal", value: decimal(cents(r)!) },
            units: { type: "integer", value: String(r.units) },
            state: { type: "string", value: r.cancelled ? "cancelled" : "confirmed" },
            kind: { type: "string", value: r.units < 0 ? "return" : "sale" },
            issued_on: { type: "date", value: r.issued },
            posted_on: { type: "date", value: r.posted },
          })),
        },
      ],
    },
    expected: {
      columns: [{ name: "total", type: check.type }],
      rows: [{ total: { type: check.type, value: check.expected } }],
      ordered: false,
      completeness: { mode: "complete" },
    },
  });
}

it("reconciles gross, discounts, taxes and returns once per issued invoice with IA01a seed facts", () => {
  const source = personaBusinessSeed().invoices.filter(
    (r) => r.company === "Sul" && r.date.startsWith("2026-01"),
  );
  expect(issued.map((r) => [r.id, r.issued, cents(r), r.units])).toEqual(
    source.map((r) => [r.nf, r.date, r.cents, sum([...r.quantities])]),
  );
  const sales = salesOnly(issued);
  expect(sum(sales.flatMap((r) => r.gross ?? []))).toBe(21000);
  expect(sum(sales.map((r) => r.discount))).toBe(500);
  expect(sum(sales.map((r) => r.tax))).toBe(1550);
  expect(net(sales)).toBe(22050);
  expect(net(issued)).toBe(22050 - 1025);
  expect(net(salesOnly(posted))).toBe(22050 + 5000);
  expect(posted.map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
  expect(issued.map((r) => cents(r))).toEqual([11025, 11025, -1025, null]);
  expect(sum(issued.flatMap((r) => (r.gross ?? []).map(() => cents(r)!)))).toBe(32050);
});

it("rounds BRL per unit once after aggregation, with ties away from zero and absent denominator", () => {
  function perUnit(amount: number, quantity: number) {
    if (quantity === 0) return null;
    const centsPerUnit =
      Math.sign(amount) *
      Math.sign(quantity) *
      Math.floor((2 * Math.abs(amount) + Math.abs(quantity)) / (2 * Math.abs(quantity)));
    return decimal(centsPerUnit);
  }
  expect(perUnit(net(issued), sum(issued.map((r) => r.units)))).toBe("23.36");
  expect(perUnit(1005, 2)).toBe("5.03");
  expect(perUnit(-1005, 2)).toBe("-5.03");
  expect(perUnit(0, 2)).toBe("0.00");
  expect(perUnit(1005, 0)).toBeNull();
});

it("detects an omitted return even though the wrong sales-only query compiles", () => {
  const { training, source } = indicatorProfile("recent");
  const wrong = compileQueryTraining(
    {
      ...training,
      sqlModel: training.sqlModel + " AND p.kind = :kind",
      parameters: [
        ...training.parameters,
        { name: "kind", type: "string", required: true, meaning: "Venda" },
      ],
    },
    source,
    indicatorCrypto,
  );
  expect(queryRequiresCases(wrong)).toBe(true);
  const { expected } = publicationCase(checks[0]);
  for (const incorrect of [decimal(net(salesOnly(issued))), "320.50", "100.00"]) {
    expect(
      caseRowsEqual([{ total: incorrect }], expected.rows, expected.columns, expected.ordered),
    ).toBe(false);
  }
});

it.each(checks)("requires a current operator report for $profile", async (check) => {
  const { training, source, publication, metric } = indicatorProfile(check.profile);
  const content = publicationCase(check);
  const cases = [{ id: "sul", required: true, content }];
  expect(metric.unit).toBe(check.unit);
  const total =
    check.unit === "UN"
      ? sum(issued.map((r) => r.units))
      : decimal(check.profile === "previous" ? net(salesOnly(posted)) : net(issued));
  const { expected } = content;
  expect(caseRowsEqual([{ total }], expected.rows, expected.columns, expected.ordered)).toBe(true);
  expect(() => assertQueryCaseCoverage(publication.package, [])).toThrow(/casos obrigatórios/);
  const approvedReport = vi.fn(async () => false);
  const savePreview = vi.fn();
  const tx = {
    findPersona: async () => ({ active: true, ownerId: "owner", authorizationVersion: 1 }),
    setAdministrativeActor: async () => undefined,
    listSources: async () => [source],
    catalog: {
      find: async () => ({
        id: publication.skillId,
        personaId: source.personaId,
        name: training.purpose,
        kind: "consulta",
        revision: publication.revision,
        training,
      }),
      cases: async () => cases,
      approvedReport,
      savePreview,
    },
  } as unknown as PersonaTransaction;
  const services = {
    crypto: indicatorCrypto,
    repository: {
      transaction: async (_locks: unknown, action: (tx: PersonaTransaction) => Promise<unknown>) =>
        action(tx),
    },
  } as unknown as PersonaServices;
  const catalog = new PersonaCatalog(services, {
    validateSession: async () => ({ owner: { id: "owner" } }),
  } as unknown as PersonaAdministration);
  await expect(catalog.preview("session", source.personaId, publication.skillId)).rejects.toThrow(
    /relatório aprovado e atual/,
  );
  expect(approvedReport).toHaveBeenCalledWith(
    source.personaId,
    publication.skillId,
    publication.revision,
    publication.hash,
    indicatorCrypto.sha256Hex(canonicalJson(cases)),
  );
  expect(savePreview).not.toHaveBeenCalled();
});
