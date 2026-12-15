import { expect, it } from "vitest";
import { campoFinancialGapCandidate } from "../../../scripts/homologation/campo-financial-gap-candidates.js";

// Authored during the test pause; execution remains pending. Placeholder SQL is never executed.
it("preserva milissegundos e oráculo independente para períodos distintos", () => {
  const candidate = campoFinancialGapCandidate("municipio-intradia", "SELECT 1");
  const sales = candidate.input.fixtures.find((seed) => seed.table === "dbo.produtovendido")!.rows;
  expect(sales).toHaveLength(7);
  expect(sales[2]!.datavenda!.value).toBe("2030-01-01T23:59:59.999Z");
  expect(sales[3]!.datavenda!.value).toBe("2030-01-02T00:00:00.000Z");
  expect(
    candidate.expected.rows.map((row) => [
      row.periodo!.value,
      row.quantidadevendas!.value,
      row.faturamento!.value,
    ]),
  ).toEqual([
    ["comparacao", "2", "90.00"],
    ["analise", "2", "30.00"],
  ]);
  expect(candidate.input).not.toHaveProperty("options");
});

it("separa CX de UN e conserva parcelas duplicadas sem dobrar os itens", () => {
  const candidate = campoFinancialGapCandidate("custos-unidades", "SELECT 1");
  expect(candidate.input.fixtures.map((seed) => seed.table)).toEqual([
    "dbo.itemprodutovendido",
    "dbo.produtovendido",
    "dbo.tipooperacaosaida",
    "dbo.parcelaprodutovendido",
  ]);
  const installments = candidate.input.fixtures[3]!.rows;
  expect(installments).toHaveLength(2);
  expect(installments[0]).toEqual(installments[1]);
  expect(
    candidate.expected.rows.map((row) => [
      row.codunidademedida!.value,
      row.quantidadeitens!.value,
      row.quantidaderegistrada!.value,
    ]),
  ).toEqual([
    ["CX", "1", "2.00"],
    ["UN", "2", "7.00"],
  ]);
  expect(candidate.expected.rows[1]!.registroscomdesconto!.value).toBe("1");
  expect(
    candidate.expected.rows.every(
      (row) => row.codpromocao!.value === null && row.codtabelapreco!.value === null,
    ),
  ).toBe(true);
  expect(candidate.input).not.toHaveProperty("options");
});

it("exige SQL explícito e não compartilha mutações de sementes", () => {
  expect(() => campoFinancialGapCandidate("custos-unidades", " ")).toThrow();
  const first = campoFinancialGapCandidate("custos-unidades", "SELECT 1");
  first.input.fixtures[0]!.rows.pop();
  expect(
    campoFinancialGapCandidate("custos-unidades", "SELECT 1").input.fixtures[0]!.rows,
  ).toHaveLength(3);
});
