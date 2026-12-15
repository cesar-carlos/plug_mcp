import {
  queryPublicationCaseSchema,
  type QueryPublicationCase,
} from "../../src/domain/persona-v2/publication-fixture.js";
import { campoQueryTables } from "./campo-query-fixtures.js";

type Profile = "vendas-resumo" | "vendas-vendedor" | "vendas-municipio" | "vendas-descontos";
type Value = string | number | null;
type Column = [string, "integer" | "string" | "decimal"];

/** Editorial candidates for the current model, never an execution or an approval. */
export function campoInstallmentCandidate(profile: Profile): QueryPublicationCase {
  const tables = campoQueryTables(profile, true);
  // All amounts are exact, deliberately different from the number of installments.
  const sales = [
    [1, 1, 2, "N"], // duplicate Sim overrides operation N
    [1, 2, 2, "N"], // Sim + Nao overrides operation N
    [1, 3, 1, "N"], // Nao + NULL overrides operation S
    [1, 4, 1, "N"], // NULL only: fallback S
    [1, 5, 2, "N"], // NULL only: fallback N
    [1, 6, 1, "N"], // no installment: fallback S
    [1, 7, 2, "N"], // no installment: fallback N
    [1, 8, 1, "S"], // non-realized sale with Sim must stay excluded
    [1, 9, 2, "N"], // another company's Sim must not include this sale
    [2, 1, 1, "N"], // another company's Sim must not override this Nao
    [2, 9, 2, "N"],
  ].map(([company, sale, operation, status]) => ({
    codempresa: company!,
    codfilial: 3,
    codprodutovendido: sale!,
    codtipooperacaosaida: operation!,
    prevenda: status!,
    datavenda: "2030-01-01T12:00:00.000Z",
    valorliquido: "10.00",
    valorbruto: "20.00",
    valordesconto: "2.00",
    codvendedor: 1,
    codmunicipio: 1,
  }));
  const seeds: Record<string, Record<string, Value>[]> = {
    "dbo.produtovendido": sales,
    "dbo.tipooperacaosaida": [
      { codempresa: 1, codtipooperacaosaida: 1, gerafinanceiro: "S" },
      { codempresa: 1, codtipooperacaosaida: 2, gerafinanceiro: "N" },
      { codempresa: 2, codtipooperacaosaida: 1, gerafinanceiro: "S" },
      { codempresa: 2, codtipooperacaosaida: 2, gerafinanceiro: "N" },
    ],
    "dbo.parcelaprodutovendido": [
      [1, 1, "Sim"],
      [1, 1, "Sim"],
      [1, 2, "Sim"],
      [1, 2, "Nao"],
      [1, 3, "Nao"],
      [1, 3, null],
      [1, 4, null],
      [1, 5, null],
      [1, 8, "Sim"],
      [2, 1, "Nao"],
      [2, 9, "Sim"],
    ].map(([company, sale, flag]) => ({
      codempresa: company!,
      codprodutovendido: sale!,
      gerafinanceiro: flag ?? null,
    })),
    "dbo.vendedor": [{ codvendedor: 1, nome: "Vendedor sintetico" }],
    "dbo.municipio": [{ codmunicipio: 1, nome: "Municipio sintetico", uf: "MT" }],
  };
  const discounts = profile === "vendas-descontos";
  const columns: Column[] = [
    ...(!discounts ? [["periodo", "string"] as Column] : []),
    ["codempresa", "integer"],
    ["codfilial", "integer"],
  ];
  if (profile === "vendas-vendedor" || discounts) columns.push(["codvendedor", "integer"]);
  if (profile === "vendas-vendedor") columns.push(["nomevendedor", "string"]);
  if (profile === "vendas-municipio")
    columns.push(
      ["codmunicipio", "integer"],
      ["nomemunicipio", "string"],
      ["ufmunicipiocliente", "string"],
    );
  columns.push(
    ...(discounts
      ? ([
          ["vendasavaliadas", "integer"],
          ["valorbruto", "decimal"],
          ["descontos", "decimal"],
          ["percentualdesconto", "decimal"],
        ] as Column[])
      : ([
          ["quantidadevendas", "integer"],
          ["faturamento", "decimal"],
        ] as Column[])),
  );
  if (profile === "vendas-resumo" || profile === "vendas-vendedor")
    columns.push(["ticketmedio", "decimal"]);
  const scalar = (type: string, value: Value) =>
    value === null ? { type: "null", value: null } : { type, value: String(value) };
  // Independently enumerated eligible identities: (1,1),(1,2),(1,4),(1,6),(2,9).
  const expected = [1, 2].flatMap((company) =>
    (discounts ? [null] : ["analise", "comparacao"]).map((period) => {
      const values: Record<string, Value> = {
        periodo: period,
        codempresa: company,
        codfilial: 3,
        codvendedor: 1,
        nomevendedor: "Vendedor sintetico",
        codmunicipio: 1,
        nomemunicipio: "Municipio sintetico",
        ufmunicipiocliente: "MT",
        quantidadevendas: company === 1 ? 4 : 1,
        faturamento: company === 1 ? "40.00" : "10.00",
        ticketmedio: "10.00",
        vendasavaliadas: company === 1 ? 4 : 1,
        valorbruto: company === 1 ? "80.00" : "20.00",
        descontos: company === 1 ? "8.00" : "2.00",
        percentualdesconto: "10.00",
      };
      return Object.fromEntries(columns.map(([name, type]) => [name, scalar(type, values[name]!)]));
    }),
  );
  return queryPublicationCaseSchema.parse({
    name: "Parcelas: precedência, duplicatas, fallback e isolamento por empresa",
    input: {
      params: {
        datainicio: "2030-01-01",
        datafim: "2030-01-01",
        ...(!discounts
          ? {
              datainiciocomparacao: "2030-01-01",
              datafimcomparacao: "2030-01-01",
            }
          : {}),
      },
      fixtures: tables.map((table) => ({
        table: table.table,
        rows: seeds[table.table]!.map((row) =>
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
      rows: expected,
      ordered: true,
    },
  });
}
