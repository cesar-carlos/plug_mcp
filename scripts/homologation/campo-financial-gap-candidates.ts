import {
  queryPublicationCaseSchema,
  type QueryPublicationCase,
} from "../../src/domain/persona-v2/publication-fixture.js";
import { campoQueryTables } from "./campo-query-fixtures.js";

type Value = string | number | null;
type Row = Record<string, Value>;
type Column = [string, "integer" | "decimal" | "string"];
export type FinancialGap = "municipio-intradia" | "custos-unidades";

/** Preparation only. Caller must bind the reviewed SQL; no database or remote writes. */
export function campoFinancialGapCandidate(gap: FinancialGap, sql: string): QueryPublicationCase {
  if (!sql.trim()) throw new Error("SQL revisado obrigatório.");
  const municipality = gap === "municipio-intradia";
  const tables = campoQueryTables(municipality ? "vendas-municipio" : "itens-resumos", true);
  const seeds: Record<string, Row[]> = {
    "dbo.tipooperacaosaida": [{ codempresa: 1, codtipooperacaosaida: 1, gerafinanceiro: "S" }],
    "dbo.parcelaprodutovendido": [],
  };
  let columns: Column[];
  let expected: Row[];
  if (municipality) {
    // Distinct periods; sentinels detect truncation, missing lower bound and inclusive next day.
    const instants = [
      ["2029-12-31T23:59:59.999Z", "1000.00"],
      ["2030-01-01T00:00:00.000Z", "10.00"],
      ["2030-01-01T23:59:59.999Z", "20.00"],
      ["2030-01-02T00:00:00.000Z", "100.00"],
      ["2030-02-01T00:00:00.000Z", "40.00"],
      ["2030-02-01T23:59:59.999Z", "50.00"],
      ["2030-02-02T00:00:00.000Z", "200.00"],
    ];
    seeds["dbo.produtovendido"] = instants.map(([datavenda, valorliquido], index) => ({
      codempresa: 1,
      codfilial: 3,
      codprodutovendido: index + 1,
      codtipooperacaosaida: 1,
      prevenda: "N",
      codmunicipio: 1,
      datavenda: datavenda!,
      valorliquido: valorliquido!,
    }));
    seeds["dbo.municipio"] = [{ codmunicipio: 1, nome: "Municipio sintetico", uf: "MT" }];
    columns = [
      ["periodo", "string"],
      ["codempresa", "integer"],
      ["codfilial", "integer"],
      ["codmunicipio", "integer"],
      ["nomemunicipio", "string"],
      ["ufmunicipiocliente", "string"],
      ["quantidadevendas", "integer"],
      ["faturamento", "decimal"],
    ];
    // ORDER BY faturamento DESC precedes periodo: comparison 90, analysis 30.
    expected = [
      ["comparacao", "90.00"],
      ["analise", "30.00"],
    ].map(([periodo, faturamento]) => ({
      periodo: periodo!,
      codempresa: 1,
      codfilial: 3,
      codmunicipio: 1,
      nomemunicipio: "Municipio sintetico",
      ufmunicipiocliente: "MT",
      quantidadevendas: 2,
      faturamento: faturamento!,
    }));
  } else {
    seeds["dbo.produtovendido"] = [
      {
        codempresa: 1,
        codprodutovendido: 1,
        codfilial: 3,
        codtipooperacaosaida: 1,
        datavenda: "2030-01-01T12:00:00.000Z",
        prevenda: "N",
      },
    ];
    seeds["dbo.parcelaprodutovendido"] = [1, 2].map(() => ({
      codempresa: 1,
      codprodutovendido: 1,
      gerafinanceiro: "Sim",
    }));
    seeds["dbo.itemprodutovendido"] = [
      {
        itemprodutovendido: "1",
        codunidademedida: "CX",
        quantidade: "2.00",
        valoritem: "20.00",
        valordesconto: "1.00",
        valoracrescimo: "0.00",
      },
      {
        itemprodutovendido: "2",
        codunidademedida: "UN",
        quantidade: "3.00",
        valoritem: "30.00",
        valordesconto: "2.00",
        valoracrescimo: "0.50",
      },
      {
        itemprodutovendido: "3",
        codunidademedida: "UN",
        quantidade: "4.00",
        valoritem: "40.00",
        valordesconto: null,
        valoracrescimo: null,
      },
    ].map((row) => ({
      codempresa: 1,
      codprodutovendido: 1,
      codproduto: 1,
      codpromocao: null,
      codtabelapreco: null,
      ...row,
    }));
    columns = [
      ["codempresa", "integer"],
      ["codproduto", "integer"],
      ["codunidademedida", "string"],
      ["codpromocao", "integer"],
      ["codtabelapreco", "integer"],
      ["quantidadeitens", "integer"],
      ["registroscomquantidade", "integer"],
      ["registroscomvalor", "integer"],
      ["registroscomdesconto", "integer"],
      ["quantidaderegistrada", "decimal"],
      ["valorregistrado", "decimal"],
      ["descontoregistrado", "decimal"],
      ["acrescimoregistrado", "decimal"],
    ];
    expected = [
      {
        codunidademedida: "CX",
        quantidadeitens: 1,
        registroscomquantidade: 1,
        registroscomvalor: 1,
        registroscomdesconto: 1,
        quantidaderegistrada: "2.00",
        valorregistrado: "20.00",
        descontoregistrado: "1.00",
        acrescimoregistrado: "0.00",
      },
      {
        codunidademedida: "UN",
        quantidadeitens: 2,
        registroscomquantidade: 2,
        registroscomvalor: 2,
        registroscomdesconto: 1,
        quantidaderegistrada: "7.00",
        valorregistrado: "70.00",
        descontoregistrado: "2.00",
        acrescimoregistrado: "0.50",
      },
    ].map((row) => ({
      codempresa: 1,
      codproduto: 1,
      codpromocao: null,
      codtabelapreco: null,
      ...row,
    }));
  }
  const scalar = (type: string, value: Value) =>
    value === null ? { type: "null", value: null } : { type, value: String(value) };
  return queryPublicationCaseSchema.parse({
    name: municipality
      ? "Município: fronteiras intradia em períodos distintos"
      : "Itens: unidades distintas sem multiplicação por parcelas",
    input: {
      sql,
      params: {
        datainicio: "2030-01-01",
        datafim: "2030-01-01",
        ...(municipality
          ? { datainiciocomparacao: "2030-02-01", datafimcomparacao: "2030-02-01" }
          : {}),
      },
      fixtures: tables.map((table) => ({
        table: table.table,
        rows: (seeds[table.table] ?? []).map((row) =>
          Object.fromEntries(
            table.columns.map((column) => [
              column.name,
              scalar(column.type, row[column.name] ?? null),
            ]),
          ),
        ),
      })),
    },
    expected: {
      columns: columns.map(([name, type]) => ({ name, type })),
      rows: expected.map((row) =>
        Object.fromEntries(columns.map(([name, type]) => [name, scalar(type, row[name]!)])),
      ),
      ordered: true,
    },
  });
}
