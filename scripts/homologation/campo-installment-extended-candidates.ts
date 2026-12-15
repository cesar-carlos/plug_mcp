import {
  queryPublicationCaseSchema,
  type QueryPublicationCase,
} from "../../src/domain/persona-v2/publication-fixture.js";
import { campoQueryTables, type CampoQueryProfile } from "./campo-query-fixtures.js";
import { campoInstallmentCandidate } from "./campo-installment-candidates.js";

export const installmentExtendedModels = {
  clientes: { profile: "vendas-clientes", file: "rascunhos/top10-clientes-por-empresa.sql" },
  distribuicoes: {
    profile: "vendas-distribuicoes",
    file: "rascunhos/valores-por-vendedor-e-cliente.sql",
  },
  composicao: { profile: "itens-cestas", file: "rascunhos/composicao-do-orcamento.sql" },
  variedade: {
    profile: "itens-variedade-perdas",
    file: "rascunhos/variedade-produtos-por-vendedor.sql",
  },
  estoque: { profile: "estoque-gestao", file: "rascunhos/cobertura-estoque-por-produto.sql" },
  custos: { profile: "itens-resumos", file: "exemplos/custos-e-tributos-do-item.sql" },
} as const satisfies Record<string, { profile: CampoQueryProfile; file: string }>;
type Model = keyof typeof installmentExtendedModels;
type Value = string | number | null;
type Row = Record<string, Value>;
type Column = [string, "integer" | "string" | "decimal" | "date"];
const date = "2030-01-01T12:00:00.000Z";
const integer = (...names: string[]): Column[] => names.map((name) => [name, "integer"]);
const decimal = (...names: string[]): Column[] => names.map((name) => [name, "decimal"]);
const string = (...names: string[]): Column[] => names.map((name) => [name, "string"]);

/** Requires the reviewed SQL explicitly: some targets are examples, not the package model. */
export function campoInstallmentExtendedCandidate(model: Model, sql: string): QueryPublicationCase {
  const profile = installmentExtendedModels[model].profile;
  const tables = campoQueryTables(profile, true);
  const base = campoInstallmentCandidate("vendas-resumo");
  const seeds: Record<string, Row[]> = Object.fromEntries(
    base.input.fixtures.map((f) => [
      f.table,
      f.rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, cell]) => [
            key,
            cell.value === null ? null : String(cell.value),
          ]),
        ),
      ),
    ]),
  );
  const sales = seeds["dbo.produtovendido"]!;
  for (const sale of sales) Object.assign(sale, { codcliente: 1, codvendedor: 1 });
  // Explicit oracle, not an implementation of the financial predicate being tested.
  const eligible = new Set(["1:1", "1:2", "1:4", "1:6", "2:9"]);
  seeds["dbo.itemprodutovendido"] = sales.map((sale) => ({
    codempresa: sale.codempresa!,
    codprodutovendido: sale.codprodutovendido!,
    itemprodutovendido: 1,
    codproduto: eligible.has(`${sale.codempresa}:${sale.codprodutovendido}`) ? 1 : 99,
    codlocalarmazenagem: 1,
    codunidademedida: "UN",
    quantidade: "2.00",
    valoritem: "10.00",
    valorunitarioliquido: "5.00",
    customedio: "1.00",
    custoreposicao: "2.00",
    valorcustofixo: "3.00",
    pontoequilibrio: "4.00",
    custovenda: "5.00",
    valoricms: "0.10",
    valoriss: "0.20",
    valoripi: "0.30",
    valorpis: "0.40",
    valorcofins: "0.50",
    valorcsll: "0.60",
    valorsimples: "0.70",
  }));
  // Stock must expose an accidental inclusion of a non-financial sale, too.
  seeds["dbo.saldoestoque"] = [1, 99].map((id) => ({
    codlocalarmazenagem: 1,
    codproduto: id,
    saldoatual: "80.00",
    quantidadepedidocompra: "0.00",
  }));
  seeds["dbo.produto"] = [1, 99].map((id) => ({
    codproduto: id,
    nome: `Produto ${id}`,
    codunidademedida: "UN",
    codmarca: 1,
    codgrupoproduto: 1,
  }));
  seeds["dbo.custoproduto"] = [];
  let columns: Column[];
  let values: Value[][];
  const params: Record<string, string | number> = {
    datainicio: "2030-01-01",
    datafim: "2030-01-01",
  };
  if (model !== "custos") params.codempresa = 1;
  switch (model) {
    case "clientes":
      columns = [
        ...integer("codempresa", "codcliente", "filiaiscomvenda", "vendas"),
        ...decimal("faturamento", "ticketmedio"),
      ];
      values = [[1, 1, 1, 4, "40.00", "10.00"]];
      break;
    case "distribuicoes":
      columns = [
        ...integer(
          "codempresa",
          "codfilial",
          "codvendedor",
          "codcliente",
          "vendas",
          "vendassemvalor",
        ),
        ...decimal("valorconhecido", "valortotal"),
      ];
      values = [[1, 3, 1, 1, 4, 0, "40.00", "40.00"]];
      break;
    case "composicao":
      columns = [
        ...integer("codempresa", "codfilial", "codprodutovendido"),
        ["datavenda", "date"],
        ...integer("linhasdeitem", "itenssemproduto", "produtosdistintos", "itenssemvalor"),
        ...decimal("valorconhecido", "valortotalitens"),
      ];
      values = [1, 2, 4, 6].map((id) => [1, 3, id, date, 1, 0, 1, 0, "10.00", "10.00"]);
      break;
    case "variedade":
      columns = integer(
        "codempresa",
        "codfilial",
        "codvendedor",
        "produtosidentificados",
        "linhasdeitem",
        "itenssemcodigo",
      );
      values = [[1, 3, 1, 1, 4, 0]];
      break;
    case "estoque":
      Object.assign(params, { codfilial: 3, codlocalarmazenagem: 1, confirmarrecorte: 1 });
      columns = [
        ...integer("codlocalarmazenagem", "codproduto"),
        ...string("nomeproduto", "codunidademedida"),
        ...decimal("saldoatual", "quantidadepedidocompra", "quantidadevendida", "demandadiaria"),
        ["situacao", "string"],
        ["diascobertura", "decimal"],
      ];
      values = [
        [1, 1, "Produto 1", "UN", "80.00", "0.00", "8.00", "8.00", "APTO", "10.00"],
        [1, 99, "Produto 99", "UN", "80.00", "0.00", null, null, "SEM VENDA OBSERVADA", null],
      ];
      break;
    case "custos":
      columns = [
        ...integer("codempresa", "codprodutovendido"),
        ["itemprodutovendido", "string"],
        ["codproduto", "integer"],
        ["codunidademedida", "string"],
        ...decimal(
          "quantidade",
          "valoritem",
          "customedio",
          "custoreposicao",
          "valorcustofixo",
          "pontoequilibrio",
          "custovenda",
          "valoricms",
          "valoriss",
          "valoripi",
          "valorpis",
          "valorcofins",
          "valorcsll",
          "valorsimples",
        ),
      ];
      values = [
        [1, 1],
        [1, 2],
        [1, 4],
        [1, 6],
        [2, 9],
      ].map(([company, sale]) => [
        company!,
        sale!,
        "1",
        1,
        "UN",
        "2.00",
        "10.00",
        "1.00",
        "2.00",
        "3.00",
        "4.00",
        "5.00",
        "0.10",
        "0.20",
        "0.30",
        "0.40",
        "0.50",
        "0.60",
        "0.70",
      ]);
      break;
  }
  const scalar = (type: string, value: Value) =>
    value === null ? { type: "null", value: null } : { type, value: String(value) };
  return queryPublicationCaseSchema.parse({
    name: `Parcelas: precedência e isolamento — ${model}`,
    input: {
      sql,
      params,
      fixtures: tables.map((table) => ({
        table: table.table,
        rows: (seeds[table.table] ?? []).map((row) =>
          Object.fromEntries(
            table.columns.map((c) => [c.name, scalar(c.type, row[c.name] ?? null)]),
          ),
        ),
      })),
    },
    expected: {
      columns: columns.map(([name, type]) => ({ name, type })),
      rows: values.map((row) =>
        Object.fromEntries(columns.map(([name, type], i) => [name, scalar(type, row[i]!)])),
      ),
      ordered: true,
      ...(model === "clientes" ? { completeness: { mode: "sql_limit", maxRows: 10 } } : {}),
    },
  });
}
