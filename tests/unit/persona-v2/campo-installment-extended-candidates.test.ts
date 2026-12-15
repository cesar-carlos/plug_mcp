import { expect, it } from "vitest";
import {
  campoInstallmentExtendedCandidate,
  installmentExtendedModels,
} from "../../../scripts/homologation/campo-installment-extended-candidates.js";
import { campoQueryTables } from "../../../scripts/homologation/campo-query-fixtures.js";

it.each(Object.keys(installmentExtendedModels) as (keyof typeof installmentExtendedModels)[])(
  "%s prepara somente sementes tipadas da fixture oficial e conserva SQL explícito",
  (model) => {
    const sql = "SELECT 1 AS placeholder"; // No SQL is executed by this contract test.
    const c = campoInstallmentExtendedCandidate(model, sql);
    const tables = campoQueryTables(installmentExtendedModels[model].profile, true);
    expect(c.input.sql).toBe(sql);
    expect(c).not.toHaveProperty("approved");
    expect(c.input.fixtures.map((f) => f.table)).toEqual(tables.map((t) => t.table));
    for (const seed of c.input.fixtures) {
      const table = tables.find((t) => t.table === seed.table)!;
      const keys = new Set<string>();
      for (const row of seed.rows) {
        expect(Object.keys(row)).toEqual(table.columns.map((col) => col.name));
        if (table.primaryKey.length) {
          const key = JSON.stringify(table.primaryKey.map((k) => row[k]));
          expect(keys.has(key)).toBe(false);
          keys.add(key);
        }
        for (const col of table.columns) {
          const cell = row[col.name]!;
          if (cell.value === null) {
            expect(col.nullable).toBe(true);
            expect(cell.type).toBe("null");
          } else {
            expect(cell.type).toBe(col.type);
          }
        }
      }
    }
    const parcels = c.input.fixtures.find((f) => f.table === "dbo.parcelaprodutovendido")!.rows;
    expect(parcels).toHaveLength(11);
    expect(parcels[0]).toEqual(parcels[1]);
    expect(c.input.fixtures.find((f) => f.table === "dbo.produtovendido")!.rows).toHaveLength(11);
    expect(() => campoInstallmentExtendedCandidate(model, " ")).toThrow();
  },
);

it("mantém resultado de cada grão, sem multiplicação pelas parcelas", () => {
  const make = (key: keyof typeof installmentExtendedModels) =>
    campoInstallmentExtendedCandidate(key, "SELECT 1");
  expect(make("clientes").expected.rows[0]!.vendas!.value).toBe("4");
  expect(make("clientes").expected.completeness).toEqual({ mode: "sql_limit", maxRows: 10 });
  expect(make("distribuicoes").expected.rows[0]!.valortotal!.value).toBe("40.00");
  expect(make("composicao").expected.rows.map((r) => r.codprodutovendido!.value)).toEqual([
    "1",
    "2",
    "4",
    "6",
  ]);
  expect(make("variedade").expected.rows[0]!.produtosidentificados!.value).toBe("1");
  expect(make("variedade").expected.rows[0]!.linhasdeitem!.value).toBe("4");
  const stock = make("estoque");
  expect(stock.input.params).toMatchObject({
    codempresa: 1,
    codfilial: 3,
    codlocalarmazenagem: 1,
    confirmarrecorte: 1,
  });
  expect(
    stock.expected.rows.map((r) => [
      r.quantidadevendida!.value,
      r.diascobertura!.value,
      r.situacao!.value,
    ]),
  ).toEqual([
    ["8.00", "10.00", "APTO"],
    [null, null, "SEM VENDA OBSERVADA"],
  ]);
  const costs = make("custos");
  expect(costs.expected.columns).toHaveLength(19);
  expect(costs.expected.rows.map((r) => [r.codempresa!.value, r.codprodutovendido!.value])).toEqual(
    [
      ["1", "1"],
      ["1", "2"],
      ["1", "4"],
      ["1", "6"],
      ["2", "9"],
    ],
  );
  expect(costs.expected.rows[0]!.itemprodutovendido).toEqual({ type: "string", value: "1" });
});

it("produtos exclusivos de vendas excluídas tornam visível regressão na variedade e no estoque", () => {
  const c = campoInstallmentExtendedCandidate("variedade", "SELECT 1");
  const rows = c.input.fixtures.find((f) => f.table === "dbo.itemprodutovendido")!.rows;
  expect(
    rows
      .filter((r) => r.codproduto!.value === "99")
      .map((r) => [r.codempresa!.value, r.codprodutovendido!.value]),
  ).toEqual([
    ["1", "3"],
    ["1", "5"],
    ["1", "7"],
    ["1", "8"],
    ["1", "9"],
    ["2", "1"],
  ]);
  rows.length = 0;
  expect(
    campoInstallmentExtendedCandidate("variedade", "SELECT 1").input.fixtures.find(
      (f) => f.table === "dbo.itemprodutovendido",
    )!.rows,
  ).toHaveLength(11);
});
