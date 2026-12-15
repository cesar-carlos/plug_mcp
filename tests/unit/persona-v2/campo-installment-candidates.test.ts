import { describe, expect, it } from "vitest";
import { campoInstallmentCandidate } from "../../../scripts/homologation/campo-installment-candidates.js";
import { campoQueryTables } from "../../../scripts/homologation/campo-query-fixtures.js";

describe("candidatos editoriais de parcelas", () => {
  it.each(["vendas-resumo", "vendas-vendedor", "vendas-municipio", "vendas-descontos"] as const)(
    "%s conserva manifesto exato, duplicatas e oráculo independente",
    (profile) => {
      const candidate = campoInstallmentCandidate(profile);
      const tables = campoQueryTables(profile, true);
      expect(candidate.input.sql).toBeUndefined();
      expect(candidate.input.fixtures.map((f) => f.table)).toEqual(tables.map((t) => t.table));
      for (const fixture of candidate.input.fixtures) {
        const table = tables.find((t) => t.table === fixture.table)!;
        if (table.primaryKey.length) {
          const keys = fixture.rows.map((row) =>
            JSON.stringify(table.primaryKey.map((key) => row[key])),
          );
          expect(new Set(keys).size).toBe(keys.length);
        }
        for (const row of fixture.rows) {
          expect(Object.keys(row)).toEqual(table.columns.map((c) => c.name));
          for (const column of table.columns) {
            if (row[column.name]!.value === null) {
              expect(column.nullable).toBe(true);
              expect(row[column.name]!.type).toBe("null");
            } else {
              expect(row[column.name]!.type).toBe(column.type);
            }
            if (!column.nullable) expect(row[column.name]!.value).not.toBeNull();
          }
        }
      }
      const parcels = candidate.input.fixtures.find(
        (f) => f.table === "dbo.parcelaprodutovendido",
      )!;
      expect(parcels.rows).toHaveLength(11);
      expect(parcels.rows[0]).toEqual(parcels.rows[1]);
      const flags = (company: number, sale: number) =>
        parcels.rows
          .filter(
            (r) =>
              r.codempresa!.value === String(company) &&
              r.codprodutovendido!.value === String(sale),
          )
          .map((r) => r.gerafinanceiro!.value);
      expect(flags(1, 2)).toEqual(["Sim", "Nao"]);
      expect(flags(1, 3)).toEqual(["Nao", null]);
      expect(flags(1, 4)).toEqual([null]);
      expect(flags(1, 5)).toEqual([null]);
      expect(flags(1, 6)).toEqual([]);
      expect(flags(1, 7)).toEqual([]);
      expect(flags(1, 9)).toEqual([]);
      expect(flags(2, 9)).toEqual(["Sim"]);
      expect(flags(2, 1)).toEqual(["Nao"]);
      const saleRows = candidate.input.fixtures.find((f) => f.table === "dbo.produtovendido")!.rows;
      expect(saleRows).toHaveLength(11);
      expect(
        saleRows.find((r) => r.codempresa!.value === "1" && r.codprodutovendido!.value === "8")!
          .prevenda!.value,
      ).toBe("S");
      // This oracle enumerates the business cases instead of reproducing SQL EXISTS.
      const eligible = [
        [1, 1],
        [1, 2],
        [1, 4],
        [1, 6],
        [2, 9],
      ];
      expect(
        eligible.map(([company, sale]) =>
          saleRows.find(
            (r) =>
              r.codempresa!.value === String(company) &&
              r.codprodutovendido!.value === String(sale),
          ),
        ),
      ).not.toContain(undefined);
      const count = profile === "vendas-descontos" ? "vendasavaliadas" : "quantidadevendas";
      expect(candidate.expected.rows.map((r) => r[count]!.value)).toEqual(
        profile === "vendas-descontos" ? ["4", "1"] : ["4", "4", "1", "1"],
      );
    },
  );
  it("município fixa oito colunas e compara os dois braços sem SQL alternativo", () => {
    const c = campoInstallmentCandidate("vendas-municipio");
    expect(c.expected.columns.map((v) => v.name)).toEqual([
      "periodo",
      "codempresa",
      "codfilial",
      "codmunicipio",
      "nomemunicipio",
      "ufmunicipiocliente",
      "quantidadevendas",
      "faturamento",
    ]);
    expect(c.expected.rows.map((r) => [r.periodo!.value, r.faturamento!.value])).toEqual([
      ["analise", "40.00"],
      ["comparacao", "40.00"],
      ["analise", "10.00"],
      ["comparacao", "10.00"],
    ]);
    expect(Object.keys(c.input.params)).toHaveLength(4);
    const next = campoInstallmentCandidate("vendas-municipio");
    c.input.fixtures[0]!.rows.length = 0;
    expect(next.input.fixtures[0]!.rows).toHaveLength(11);
  });
});
