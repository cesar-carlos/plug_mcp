import { createRequire } from "node:module";
import type { Dialeto } from "../../../domain/entities/dialeto.js";
import { DomainError } from "../../../domain/errors/domain-error.js";
import {
  sqlParserFailure,
  sqlValidationFailure,
} from "../../../domain/errors/sql-validation-diagnostic.js";
import { ERROR_CODES } from "../../../domain/errors/error-codes.js";
import { delimitParserSubtraction } from "./sql-parser-subtraction.js";
import { normalizeParserLikeEscape } from "./sql-parser-like-escape.js";
import { normalizeParserCountBig } from "./sql-parser-count-big.js";

export interface JoinEqualityAst {
  readonly leftAlias: string;
  readonly leftColumn: string;
  readonly rightAlias: string;
  readonly rightColumn: string;
}

const require = createRequire(import.meta.url);
const { Parser } = require("node-sql-parser") as {
  Parser: new () => {
    astify(sql: string, opt?: { database?: string }): unknown;
    exprToSQL(ast: unknown, opt?: { database?: string }): string;
  };
};

const parser = new Parser();

export type ParserDatabase = "transactsql" | "postgresql" | "firebird";

export const parserDatabaseForDialeto = (dialeto: Dialeto): ParserDatabase => {
  if (dialeto === "postgres") {
    return "postgresql";
  }
  // Firebird: node-sql-parser não tem dialeto próprio. Treino parseia SELECT ANSI
  // via transactsql. FIRST/CONTAINING no sqlModelo → INVALID_SQL em parseSqlModelo.
  // SQL livre depois de publicar continua DIALECT_UNSUPPORTED (consultar/inspecionar).
  return "transactsql";
};

/** Recusa SQL livre no Firebird depois de publicar (não o parser de treino). */
export const recusarSqlLivreFirebird = (): never => {
  throw DomainError.pacote({
    code: ERROR_CODES.DIALECT_UNSUPPORTED,
    message: "SQL livre não é suportado neste dialeto.",
    hint: "Firebird: só consulta exemplo (consultar_dados / inspecionar_consulta sem sql). Não reenvie SQL livre neste dialeto. Treino (treinar_com_sql / validar_skill) não é DIALECT_UNSUPPORTED.",
  });
};

export interface SqlAstTabela {
  readonly derived?: SqlAstSelect;
  readonly nome: string;
  readonly alias: string | null;
  readonly isCte: boolean;
  readonly isSubquery: boolean;
}

export interface SqlAstColuna {
  readonly existenceIndicator?: true;
  readonly refs: readonly SqlAstColumnRef[];
  readonly expr: string;
  readonly alias: string;
  readonly table: string | null;
  readonly column: string | null;
  readonly isStar: boolean;
  readonly isExpression: boolean;
  readonly isAggregate: boolean;
  readonly explicitAlias?: boolean;
}

export interface SqlAstJoin {
  readonly tipoJoin: string;
  readonly tabela: string;
  readonly alias: string | null;
  readonly on: string | null;
  readonly equalities: readonly JoinEqualityAst[];
}

export interface SqlAstColumnRef {
  readonly table: string | null;
  readonly column: string;
}

export interface SqlAstSelect {
  /** Set only from a SELECT 1 directly used as a WHERE existence predicate. */
  readonly predicateExists?: true;
  readonly existenceProjection?: true;
  /** Physical scope refs; only standalone ORDER BY output aliases are expanded. */
  readonly scopeRefs?: readonly SqlAstColumnRef[];
  readonly unresolvedFieldUses?: boolean;
  readonly usageRefs?: Readonly<
    Record<"projecao" | "filtro" | "join" | "agrupamento" | "ordenacao", readonly SqlAstColumnRef[]>
  >;
  readonly whereAst: unknown;
  readonly sql: string;
  readonly database: ParserDatabase;
  readonly tabelas: readonly SqlAstTabela[];
  readonly colunas: readonly SqlAstColuna[];
  readonly joins: readonly SqlAstJoin[];
  readonly temWhere: boolean;
  readonly temHaving: boolean;
  readonly temAgregacao: boolean;
  readonly temAgregacaoLocal: boolean;
  readonly temGroupBy: boolean;
  readonly temOrderBy: boolean;
  readonly simplePaginationOrder?: boolean;
  readonly simplePaginationProjection?: boolean;
  readonly temLimite: boolean;
  /** Only a plain outer MSSQL TOP literal; not PERCENT, OFFSET or another limit form. */
  readonly literalTop?: number;
  readonly temStar: boolean;
  readonly temLiteralTextoFiltro: boolean;
  readonly groupByCount: number;
  readonly groupByRefs: readonly SqlAstColumnRef[];
  readonly filtroRefs: readonly SqlAstColumnRef[];
  readonly orderByRefs: readonly SqlAstColumnRef[];
  readonly subqueries: readonly SqlAstSelect[];
  readonly setBranches: readonly SqlAstSelect[];
  readonly setOp: string | null;
  readonly cteNomes: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const readString = (value: unknown): string | null => {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  if (isRecord(value) && typeof value.value === "string") {
    return value.value;
  }
  if (isRecord(value) && isRecord(value.expr) && typeof value.expr.value === "string") {
    return value.expr.value;
  }
  return null;
};

const columnName = (value: unknown): string | null => {
  if (typeof value === "string") {
    return value;
  }
  if (isRecord(value)) {
    return readString(value.expr) ?? readString(value.value) ?? readString(value.column);
  }
  return null;
};

const exprToSql = (node: unknown, database: ParserDatabase): string => {
  if (node == null) {
    return "";
  }
  try {
    return parser.exprToSQL(structuredClone(node), { database });
  } catch {
    return "";
  }
};

export const collectGuaranteedEqualities = (node: unknown): JoinEqualityAst[] => {
  if (!isRecord(node)) {
    return [];
  }
  if (node.type === "binary_expr" && node.operator === "AND") {
    return [...collectGuaranteedEqualities(node.left), ...collectGuaranteedEqualities(node.right)];
  }
  if (node.type === "binary_expr" && node.operator === "OR") {
    const right = new Set(collectGuaranteedEqualities(node.right).map((eq) => JSON.stringify(eq)));
    return collectGuaranteedEqualities(node.left).filter((eq) => right.has(JSON.stringify(eq)));
  }
  if (node.type === "binary_expr" && node.operator === "=") {
    const left = isRecord(node.left) ? node.left : null;
    const right = isRecord(node.right) ? node.right : null;
    if (left?.type === "column_ref" && right?.type === "column_ref") {
      const leftAlias = readString(left.table);
      const leftColumn = columnName(left.column);
      const rightAlias = readString(right.table);
      const rightColumn = columnName(right.column);
      if (leftAlias && leftColumn && rightAlias && rightColumn) {
        return [{ leftAlias, leftColumn, rightAlias, rightColumn }];
      }
    }
  }
  return [];
};

const walkNodes = (node: unknown, visit: (item: Record<string, unknown>) => void): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      walkNodes(item, visit);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }
  visit(node);
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") {
      walkNodes(value, visit);
    }
  }
};

const isSelectNode = (node: Record<string, unknown>): boolean =>
  node.type === "select" || (isRecord(node.ast) && node.ast.type === "select");

/** Walk AST skipping nested SELECT so correlated subquery columns stay on the child. */
const walkNodesSkipNestedSelect = (
  node: unknown,
  visit: (item: Record<string, unknown>) => void,
): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      walkNodesSkipNestedSelect(item, visit);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }
  if (node.type === "select") {
    return;
  }
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "ast" && isRecord(value) && value.type === "select") {
      continue;
    }
    if (value && typeof value === "object" && isRecord(value) && isSelectNode(value)) {
      continue;
    }
    if (value && typeof value === "object") {
      walkNodesSkipNestedSelect(value, visit);
    }
  }
};

const STRING_LITERAL_TYPES = new Set(["single_quote_string", "string"]);

const hasStringLiteral = (node: unknown): boolean => {
  let found = false;
  walkNodesSkipNestedSelect(node, (item) => {
    if (typeof item.type === "string" && STRING_LITERAL_TYPES.has(item.type)) {
      found = true;
    }
  });
  return found;
};

const groupByColumns = (ast: Record<string, unknown>): unknown[] => {
  if (Array.isArray(ast.groupby)) {
    return ast.groupby;
  }
  if (isRecord(ast.groupby)) {
    if (Array.isArray(ast.groupby.columns)) {
      return ast.groupby.columns;
    }
    if (Array.isArray(ast.groupby.expr)) {
      return ast.groupby.expr;
    }
  }
  return [];
};

const collectRefsFromNode = (node: unknown): { table: string | null; column: string }[] => {
  const out: { table: string | null; column: string }[] = [];
  walkNodesSkipNestedSelect(node, (item) => {
    if (item.type !== "column_ref") {
      return;
    }
    const column = columnName(item.column);
    if (column && column !== "*") {
      out.push({ table: readString(item.table), column });
    }
  });
  return out;
};

const collectFiltroRefs = (ast: Record<string, unknown>): SqlAstColumnRef[] => [
  ...collectRefsFromNode(ast.columns),
  ...collectRefsFromNode(ast.where),
  ...collectRefsFromNode(ast.having),
  ...collectRefsFromNode(ast.groupby),
  ...collectRefsFromNode(ast.orderby),
  ...collectRefsFromNode(ast.distinct),
  ...collectFromOnNodes(ast.from).flatMap(collectRefsFromNode),
];

const collectFromOnNodes = (from: unknown): unknown[] =>
  asArray(from)
    .map((item) => (isRecord(item) ? item.on : null))
    .filter((item) => item != null);

const hasAggr = (node: unknown): boolean => {
  let found = false;
  walkNodes(node, (item) => {
    if (item.type === "aggr_func") {
      found = true;
    }
  });
  return found;
};

/** ROW_NUMBER/LAG (`function`/`window_func`) and SUM() OVER (`aggr_func` + over). */
const hasWindow = (node: unknown): boolean => {
  let found = false;
  walkNodes(node, (item) => {
    if (item.type === "window" || item.type === "window_func" || item.over != null) {
      found = true;
    }
  });
  return found;
};

const hasStar = (node: unknown): boolean => {
  let found = false;
  walkNodes(node, (item) => {
    if (item.type === "column_ref" && columnName(item.column) === "*") {
      found = true;
    }
  });
  return found;
};

const cteName = (item: unknown): string | null => {
  if (!isRecord(item)) {
    return null;
  }
  if (isRecord(item.name)) {
    return readString(item.name.value) ?? readString(item.name);
  }
  return readString(item.name);
};

const cteStmt = (item: unknown): unknown => {
  if (!isRecord(item)) {
    return null;
  }
  if (isRecord(item.stmt) && item.stmt.ast) {
    return item.stmt.ast;
  }
  return item.stmt ?? null;
};

const joinTipo = (join: unknown): string => {
  if (typeof join === "string") {
    return join.toLowerCase();
  }
  if (isRecord(join) && typeof join.type === "string") {
    return join.type.toLowerCase();
  }
  return "inner";
};

interface FromItem {
  db?: unknown;
  table?: unknown;
  as?: unknown;
  join?: unknown;
  on?: unknown;
  expr?: unknown;
}

const parseFromItem = (
  item: unknown,
  database: ParserDatabase,
  ctes: ReadonlyMap<string, SqlAstSelect | null>,
): { tabela: SqlAstTabela | null; join: SqlAstJoin | null } => {
  if (!isRecord(item)) {
    return { tabela: null, join: null };
  }
  const from = item as FromItem;
  if (isRecord(from.expr) && from.expr.ast) {
    return {
      tabela: {
        derived: fromSelectAst(from.expr.ast, "", database, ctes),
        nome: readString(from.as) ?? "_subquery",
        alias: readString(from.as),
        isCte: false,
        isSubquery: true,
      },
      join: from.join
        ? {
            tipoJoin: joinTipo(from.join),
            tabela: readString(from.as) ?? "_subquery",
            alias: readString(from.as),
            on: from.on ? exprToSql(from.on, database) : null,
            equalities: collectGuaranteedEqualities(from.on),
          }
        : null,
    };
  }
  const tableName = readString(from.table);
  if (!tableName) {
    return { tabela: null, join: null };
  }
  const schema = readString(from.db);
  const nome = schema ? `${schema}.${tableName}` : tableName;
  const alias = readString(from.as);
  const tabela: SqlAstTabela = {
    nome,
    alias,
    isCte: ctes.has(nome.toLowerCase()),
    isSubquery: false,
  };
  if (!from.join) {
    return { tabela, join: null };
  }
  return {
    tabela,
    join: {
      tipoJoin: joinTipo(from.join),
      tabela: nome,
      alias,
      on: from.on ? exprToSql(from.on, database) : null,
      equalities: collectGuaranteedEqualities(from.on),
    },
  };
};

const parseColumns = (
  columns: unknown,
  database: ParserDatabase,
): { colunas: SqlAstColuna[]; temStar: boolean; temAgregacao: boolean } => {
  const colunas: SqlAstColuna[] = [];
  let temStar = false;
  let temAgregacao = false;
  for (const item of asArray(columns)) {
    if (!isRecord(item)) {
      continue;
    }
    const exprNode = item.expr;
    const star = hasStar(exprNode);
    const aggregate = hasAggr(exprNode) && !hasWindow(exprNode);
    const isColumnRef = isRecord(exprNode) && exprNode.type === "column_ref";
    const table = isColumnRef ? readString(exprNode.table) : null;
    const column = isColumnRef ? columnName(exprNode.column) : null;
    const alias = readString(item.as) ?? column ?? "";
    const expr = exprToSql(exprNode, database) || (column ?? "");
    if (star) {
      temStar = true;
    }
    if (aggregate) {
      temAgregacao = true;
    }
    colunas.push({
      refs: collectRefsFromNode(exprNode),
      expr,
      alias,
      ...(readString(item.as) ? { explicitAlias: true } : {}),
      table,
      column,
      isStar: star,
      isExpression: !isColumnRef,
      isAggregate: aggregate,
    });
  }
  return { colunas, temStar, temAgregacao };
};

const pushSelectNode = (out: unknown[], node: Record<string, unknown>): void => {
  if (node.type === "select") {
    out.push(node);
    return;
  }
  if (isRecord(node.ast) && node.ast.type === "select") {
    out.push(node.ast);
  }
};

const collectSelectsIn = (node: unknown, out: unknown[]): void => {
  if (Array.isArray(node)) {
    for (const item of node) collectSelectsIn(item, out);
    return;
  }
  if (!isRecord(node)) return;
  if (node.type === "select" || (isRecord(node.ast) && node.ast.type === "select")) {
    pushSelectNode(out, node);
    return;
  }
  for (const value of Object.values(node)) collectSelectsIn(value, out);
};

// EXISTS with a constant projection only tests row existence. Its WHERE/JOIN
// field uses are checked in the child SELECT, including correlated references.
// Do not extend this exception to scalar subqueries or value projections.
const collectUnresolvedPredicateSelects = (node: unknown, out: unknown[]): void => {
  if (isRecord(node)) {
    if (
      node.type === "binary_expr" &&
      ["AND", "OR"].includes(String(node.operator).toUpperCase())
    ) {
      collectUnresolvedPredicateSelects(node.left, out);
      collectUnresolvedPredicateSelects(node.right, out);
      return;
    }
    const args = isRecord(node.args) ? asArray(node.args.value) : [];
    const operand =
      node.type === "function" && functionName(node.name) === "EXISTS" && args.length === 1
        ? args[0]
        : node.type === "unary_expr" && node.operator === "NOT EXISTS"
          ? node.expr
          : undefined;
    const query = isRecord(operand) && isRecord(operand.ast) ? operand.ast : undefined;
    const columns = query ? asArray(query.columns) : [];
    const expr = columns.length === 1 && isRecord(columns[0]) ? columns[0].expr : undefined;
    if (
      query?.type === "select" &&
      !query._next &&
      !query.set_op &&
      isRecord(expr) &&
      expr.type === "number" &&
      expr.value === 1
    )
      return;
  }
  collectSelectsIn(node, out);
};

const collectSubqueryAsts = (select: Record<string, unknown>): unknown[] => {
  const out: unknown[] = [];
  for (const item of asArray(select.from)) {
    if (isRecord(item) && isRecord(item.expr) && item.expr.ast) {
      out.push(item.expr.ast);
    }
  }
  collectSelectsIn(select.where, out);
  collectSelectsIn(select.having, out);
  collectSelectsIn(select.columns, out);
  collectSelectsIn(select.groupby, out);
  collectSelectsIn(select.orderby, out);
  for (const on of collectFromOnNodes(select.from)) {
    collectSelectsIn(on, out);
  }
  return out;
};

const existencePredicates = (node: unknown, result = new Set<unknown>()): Set<unknown> => {
  if (!isRecord(node)) return result;
  if (node.type === "binary_expr" && ["AND", "OR"].includes(String(node.operator).toUpperCase())) {
    existencePredicates(node.left, result);
    existencePredicates(node.right, result);
    return result;
  }
  const args = isRecord(node.args) ? asArray(node.args.value) : [];
  const operand =
    node.type === "function" && functionName(node.name) === "EXISTS" && args.length === 1
      ? args[0]
      : node.type === "unary_expr" && node.operator === "NOT EXISTS"
        ? node.expr
        : undefined;
  const query = isRecord(operand) && isRecord(operand.ast) ? operand.ast : undefined;
  const columns = query ? asArray(query.columns) : [];
  const expr = columns.length === 1 && isRecord(columns[0]) ? columns[0].expr : undefined;
  if (query?.type === "select" && isRecord(expr) && expr.type === "number" && expr.value === 1)
    result.add(query);
  return result;
};

const fromSelectAst = (
  ast: unknown,
  sql: string,
  database: ParserDatabase,
  inheritedCtes: ReadonlyMap<string, SqlAstSelect | null> = new Map(),
): SqlAstSelect => {
  if (!isRecord(ast) || ast.type !== "select") {
    throw sqlValidationFailure(
      DomainError.pacote({
        code: ERROR_CODES.INVALID_SQL,
        message: "Só SELECT pode treinar o grafo.",
        hint: "Envie um SELECT (CTE WITH ... SELECT também vale). INSERT/UPDATE/DELETE/DDL não são aceitos no treino.",
      }),
      "select_required",
    );
  }
  // Bind each CTE once in lexical order. Pending names shadow outer bindings,
  // but never become physical tables or authorize recursion/forward references.
  const ctes = new Map(inheritedCtes);
  const localNames = new Set<string>();
  const cteQueries: SqlAstSelect[] = [];
  const refuseCte = (): never => {
    throw sqlValidationFailure(
      DomainError.pacote({
        code: ERROR_CODES.INVALID_SQL,
        message: "CTE duplicada, recursiva ou com referência futura não suportada.",
        hint: "Declare CTEs não recursivas em ordem de dependência, com nomes únicos.",
      }),
      "cte_binding",
    );
  };
  for (const item of asArray(ast.with)) {
    const name = cteName(item)?.toLowerCase();
    if (!name || localNames.has(name)) refuseCte();
    localNames.add(name!);
    ctes.set(name!, null);
  }
  for (const item of asArray(ast.with)) {
    const query = fromSelectAst(cteStmt(item), sql, database, ctes);
    ctes.set(cteName(item)!.toLowerCase(), query);
    cteQueries.push(query);
  }
  const cteNomes = [...ctes.keys()];
  const tabelas: SqlAstTabela[] = [];
  const joins: SqlAstJoin[] = [];
  for (const item of asArray(ast.from)) {
    const parsed = parseFromItem(item, database, ctes);
    if (parsed.tabela) {
      if (parsed.tabela.isCte) {
        const derived = ctes.get(parsed.tabela.nome.toLowerCase()) ?? refuseCte();
        tabelas.push({ ...parsed.tabela, derived });
      } else {
        tabelas.push(parsed.tabela);
      }
    }
    if (parsed.join) {
      joins.push(parsed.join);
    }
  }
  const predicates = existencePredicates(ast.where);
  const projectedPredicates = new Set<unknown>();
  walkNodesSkipNestedSelect(ast.columns, (node) => {
    if (node.type === "case" && node.expr == null)
      for (const arg of asArray(node.args))
        if (isRecord(arg) && arg.type === "when")
          existencePredicates(arg.cond, projectedPredicates);
  });
  const parsedColumns = parseColumns(ast.columns, database);
  const { temStar, temAgregacao } = parsedColumns;
  const colunas = parsedColumns.colunas.map((column, index) => {
    const queries: unknown[] = [];
    collectSelectsIn(asArray(ast.columns)[index], queries);
    return queries.some((query) => projectedPredicates.has(query))
      ? { ...column, existenceIndicator: true as const }
      : column;
  });
  const subqueries = [
    ...cteQueries,
    ...collectSubqueryAsts(ast).map((sub) => ({
      ...fromSelectAst(sub, sql, database, ctes),
      ...(predicates.has(sub) || projectedPredicates.has(sub)
        ? { predicateExists: true as const }
        : {}),
      ...(projectedPredicates.has(sub) ? { existenceProjection: true as const } : {}),
    })),
  ];
  const setOp = typeof ast.set_op === "string" ? ast.set_op.toLowerCase() : null;
  const setBranches =
    isRecord(ast._next) && ast._next.type === "select"
      ? [fromSelectAst(ast._next, sql, database, ctes)]
      : [];
  const nestedStar =
    subqueries.some((sub) => sub.temStar) || setBranches.some((sub) => sub.temStar);
  const nestedAggr =
    subqueries.some((sub) => sub.temAgregacao) || setBranches.some((sub) => sub.temAgregacao);
  const groupCols = groupByColumns(ast);
  const filtroRefs = collectFiltroRefs(ast);
  const orderScopeRefs = asArray(ast.orderby).flatMap((term): SqlAstColumnRef[] => {
    const expr = isRecord(term) ? term.expr : undefined;
    if (isRecord(expr) && expr.type === "column_ref" && !readString(expr.table)) {
      const name = columnName(expr.column)?.toLowerCase();
      const outputs = colunas.filter((column) => column.alias.toLowerCase() === name);
      if (outputs.length > 1) {
        throw DomainError.pacote({
          code: ERROR_CODES.COLUNA_AMBIGUA,
          message: "Alias de saída duplicado no ORDER BY.",
          hint: "Use aliases distintos e ordene pelo alias único da projeção.",
        });
      }
      if (outputs.length === 1) return [...outputs[0]!.refs];
    }
    return collectRefsFromNode(term);
  });
  const clauseRefs = (nodes: unknown): SqlAstColumnRef[] => {
    const refs = collectRefsFromNode(nodes);
    for (const item of asArray(nodes)) {
      const expr = isRecord(item) && isRecord(item.expr) ? item.expr : item;
      if (isRecord(expr) && expr.type === "number") {
        const index = Number(expr.value) - 1;
        if (Number.isInteger(index) && colunas[index]) refs.push(...colunas[index].refs);
      }
    }
    return refs;
  };
  const windowGrouping: SqlAstColumnRef[] = [],
    windowOrdering: SqlAstColumnRef[] = [],
    conditions: SqlAstColumnRef[] = [];
  const nestedUseQueries: unknown[] = [];
  for (const node of [
    ast.columns,
    ast.having,
    ast.groupby,
    ast.orderby,
    ...collectFromOnNodes(ast.from),
  ])
    collectSelectsIn(node, nestedUseQueries);
  collectUnresolvedPredicateSelects(ast.where, nestedUseQueries);
  let unresolvedFieldUses = ast.window != null;
  const distinct =
    (typeof ast.distinct === "string" && ast.distinct.toUpperCase() === "DISTINCT") ||
    (isRecord(ast.distinct) && ast.distinct.type != null && ast.distinct.type !== "null");
  walkNodesSkipNestedSelect(ast.columns, (node) => {
    if (node.type === "case") {
      conditions.push(...collectRefsFromNode(node));
      collectSelectsIn(node, nestedUseQueries);
    }
    if (node.type === "aggr_func") windowGrouping.push(...collectRefsFromNode(node.args));
    if (isRecord(node.over)) {
      if (!isRecord(node.over.as_window_specification)) unresolvedFieldUses = true;
      // Parsers wrap window specifications in `as_window_specification`.
      const wrapper = isRecord(node.over.as_window_specification)
        ? node.over.as_window_specification
        : node.over;
      const spec = isRecord(wrapper.window_specification) ? wrapper.window_specification : wrapper;
      windowGrouping.push(...collectRefsFromNode(spec.partitionby));
      windowOrdering.push(...collectRefsFromNode(spec.orderby));
    }
  });
  for (const clause of [ast.having, ast.orderby]) {
    walkNodesSkipNestedSelect(clause, (node) => {
      if (node.type === "aggr_func") windowGrouping.push(...collectRefsFromNode(node.args));
    });
  }
  return {
    scopeRefs: [...collectFiltroRefs({ ...ast, orderby: null }), ...orderScopeRefs],
    unresolvedFieldUses:
      unresolvedFieldUses || nestedUseQueries.some((query) => !projectedPredicates.has(query)),
    usageRefs: {
      projecao: collectRefsFromNode(ast.columns),
      filtro: [
        ...collectRefsFromNode(ast.where),
        ...collectRefsFromNode(ast.having),
        ...conditions,
      ],
      join: collectFromOnNodes(ast.from).flatMap(collectRefsFromNode),
      agrupamento: [
        ...clauseRefs(groupCols),
        ...windowGrouping,
        ...(distinct ? collectRefsFromNode(ast.columns) : []),
        ...collectRefsFromNode(ast.distinct),
      ],
      ordenacao: [...clauseRefs(ast.orderby), ...windowOrdering],
    },
    whereAst: ast.where,
    sql,
    database,
    tabelas,
    colunas,
    joins,
    temWhere: ast.where != null,
    temHaving: ast.having != null,
    temAgregacaoLocal: temAgregacao,
    temAgregacao: temAgregacao || nestedAggr,
    temGroupBy: groupCols.length > 0,
    temOrderBy: ast.orderby != null && asArray(ast.orderby).length > 0,
    simplePaginationOrder: asArray(ast.orderby).every(
      (term) =>
        isRecord(term) &&
        isRecord(term.expr) &&
        term.expr.type === "column_ref" &&
        !term.nulls &&
        !term.expr.collate,
    ),
    simplePaginationProjection:
      !distinct && colunas.every((column) => !column.isExpression && !column.isStar),
    // PostgreSQL parser emits limit:{value:[]} even when SQL has no LIMIT/OFFSET.
    temLimite:
      (ast.limit != null &&
        (!isRecord(ast.limit) || !Array.isArray(ast.limit.value) || ast.limit.value.length > 0)) ||
      ast.top != null,
    ...(database === "transactsql" &&
    isRecord(ast.top) &&
    typeof ast.top.value === "number" &&
    Number.isSafeInteger(ast.top.value) &&
    ast.top.value > 0 &&
    ast.top.percent == null &&
    ast.limit == null &&
    Object.keys(ast.top).every((key) => ["value", "percent", "parentheses"].includes(key))
      ? { literalTop: ast.top.value }
      : {}),
    temStar: temStar || nestedStar,
    temLiteralTextoFiltro:
      hasStringLiteral(ast.where) ||
      hasStringLiteral(ast.having) ||
      subqueries.some((sub) => sub.temLiteralTextoFiltro) ||
      setBranches.some((sub) => sub.temLiteralTextoFiltro),
    groupByCount: groupCols.length,
    groupByRefs: collectRefsFromNode(ast.groupby),
    filtroRefs,
    orderByRefs: collectRefsFromNode(ast.orderby),
    subqueries,
    setBranches,
    setOp,
    cteNomes,
  };
};

const tryAstify = (sql: string, database: ParserDatabase): unknown =>
  parser.astify(database === "transactsql" ? delimitParserSubtraction(sql) : sql, { database });

export const parseSelect = (
  sql: string,
  dialeto: Dialeto,
  options: { allowSchemaQualifiedTables?: boolean } = {},
): SqlAstSelect => {
  if (sql.length > 100_000) {
    throw DomainError.pacote({
      code: ERROR_CODES.CONSULTA_ORCAMENTO,
      message: "SQL excede o limite de 100 KB.",
      hint: "Reduza a consulta.",
    });
  }
  assertLexicalBudget(sql);
  const database = parserDatabaseForDialeto(dialeto);
  let ast: unknown;
  try {
    const analysisSql =
      dialeto === "mssql" && options.allowSchemaQualifiedTables
        ? normalizeParserLikeEscape(sql)
        : sql;
    ast = tryAstify(
      dialeto === "mssql" ? normalizeParserCountBig(analysisSql) : analysisSql,
      database,
    );
  } catch (cause) {
    const janela = /\bOVER\s*\(/i.test(sql);
    throw sqlParserFailure(
      DomainError.pacote({
        code: ERROR_CODES.INVALID_SQL,
        message: janela
          ? "Não foi possível interpretar a função de janela (OVER) neste dialeto."
          : "Não foi possível interpretar o SQL neste dialeto.",
        hint: janela
          ? "Reescreva PARTITION BY / ORDER BY da janela conforme o guia do dialeto do acesso."
          : "Ajuste o SQL conforme o guia do dialeto do acesso.",
      }),
      cause,
      dialeto,
    );
  }
  const statements: unknown[] = Array.isArray(ast) ? ast : [ast];
  if (statements.length !== 1) {
    throw sqlValidationFailure(
      DomainError.pacote({
        code: ERROR_CODES.INVALID_SQL,
        message: "SQL não pode conter um segundo comando.",
        hint: "Envie um único SELECT, sem ponto-e-vírgula no meio.",
      }),
      "multiple_statements",
    );
  }
  const first = statements[0];
  if (!isRecord(first) || first.type !== "select") {
    throw sqlValidationFailure(
      DomainError.pacote({
        code: ERROR_CODES.INVALID_SQL,
        message: "Só SELECT pode treinar o grafo.",
        hint: "Envie um SELECT (CTE WITH ... SELECT também vale). INSERT/UPDATE/DELETE/DDL não são aceitos no treino.",
      }),
      "select_required",
    );
  }
  assertReadOnlyAst(first, dialeto, options.allowSchemaQualifiedTables === true);
  return fromSelectAst(first, sql, database);
};

/** Bound parser work before allocating a deeply nested AST. Ignore quotes/comments. */
const assertLexicalBudget = (sql: string): void => {
  let depth = 0,
    tokens = 0;
  const pieces =
    sql.match(
      /'(?:''|[^'])*'|"(?:""|[^"])*"|\[(?:\]\]|[^\]])*\]|--[^\r\n]*|\/\*[\s\S]*?\*\/|\(|\)|\w+|[^\s]/g,
    ) ?? [];
  for (const piece of pieces) {
    if (piece.startsWith("--") || piece.startsWith("/*")) {
      continue;
    }
    if (++tokens > 10_000 || (piece === "(" && ++depth > 64)) {
      throw DomainError.pacote({
        code: ERROR_CODES.CONSULTA_ORCAMENTO,
        message: "SQL excede a complexidade permitida.",
        hint: "Divida a consulta.",
      });
    }
    if (piece === ")") {
      depth--;
    }
  }
};

const SAFE_COMMON_FUNCTIONS = new Set(
  "COUNT SUM AVG MIN MAX CAST COALESCE NULLIF ABS ROUND FLOOR CEILING CEIL POWER SQRT SIGN MOD CONCAT SUBSTRING TRIM LTRIM RTRIM UPPER LOWER REPLACE LEFT RIGHT LENGTH CHAR_LENGTH ROW_NUMBER RANK DENSE_RANK LAG LEAD FIRST_VALUE LAST_VALUE NTILE EXTRACT CURRENT_DATE CURRENT_TIMESTAMP".split(
    " ",
  ),
);
const SAFE_DIALECT_FUNCTIONS: Readonly<Record<Dialeto, ReadonlySet<string>>> = {
  postgres: new Set(
    "NOW DATE_TRUNC DATE_PART TO_CHAR TO_DATE TO_TIMESTAMP AGE GREATEST LEAST REGEXP_REPLACE STRING_AGG BOOL_AND BOOL_OR STDDEV VARIANCE".split(
      " ",
    ),
  ),
  mssql: new Set(
    "COUNT_BIG ISNULL LEN CONVERT TRY_CONVERT TRY_CAST GETDATE GETUTCDATE SYSDATETIME DATEADD DATEDIFF DATEDIFF_BIG DATEPART DATENAME YEAR MONTH DAY EOMONTH DATEFROMPARTS FORMAT IIF STRING_AGG STDEV VAR".split(
      " ",
    ),
  ),
  sybase: new Set(
    "ISNULL LEN CONVERT GETDATE DATEADD DATEDIFF DATEPART DATENAME YEAR MONTH DAY".split(" "),
  ),
  firebird: new Set("CHAR_LENGTH POSITION IIF DATEDIFF DATEADD EXTRACT LIST".split(" ")),
};

const functionName = (value: unknown): string => {
  if (typeof value === "string") {
    return value.toUpperCase();
  }
  if (!isRecord(value)) {
    return "";
  }
  const parts = asArray(value.name);
  return [readString(value.schema), ...parts.map((part) => readString(part) ?? "")]
    .filter(Boolean)
    .join(".")
    .toUpperCase();
};

const MSSQL_DATE_UNITS = new Set(
  "year yy yyyy quarter qq q month mm m dayofyear dy y day dd d weekday dw w week wk ww hour hh minute mi n second ss s millisecond ms microsecond mcs nanosecond ns".split(
    " ",
  ),
);

// The T-SQL parser models bare dateparts as column references. Preserve real
// references elsewhere, including date expressions with a column named day.
function normalizeDateUnit(args: unknown): void {
  if (!isRecord(args) || !Array.isArray(args.value) || args.value.length !== 3) return;
  const unit: unknown = args.value[0];
  if (
    isRecord(unit) &&
    unit.type === "column_ref" &&
    unit.table == null &&
    unit.db == null &&
    unit.schema == null &&
    unit.server == null &&
    unit.collate == null &&
    typeof unit.column === "string" &&
    MSSQL_DATE_UNITS.has(unit.column.toLowerCase())
  ) {
    args.value[0] = { type: "origin", value: unit.column };
  }
}

const assertReadOnlyAst = (
  root: unknown,
  dialeto: Dialeto,
  allowSchemaQualifiedTables = false,
): void => {
  const pending: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }];
  let count = 0;
  while (pending.length > 0) {
    const entry = pending.pop();
    if (!entry) {
      break;
    }
    if (++count > 20_000 || entry.depth > 64) {
      throw DomainError.pacote({
        code: ERROR_CODES.CONSULTA_ORCAMENTO,
        message: "SQL excede a complexidade permitida.",
        hint: "Divida a consulta.",
      });
    }
    const node = entry.value;
    if (isRecord(node)) {
      if (
        allowSchemaQualifiedTables &&
        node.type === "column_ref" &&
        (node.db != null || node.schema != null || node.server != null)
      ) {
        throw DomainError.pacote({
          code: ERROR_CODES.SQL_EFEITO_COLATERAL,
          message: "Qualifique colunas somente pelo alias local publicado.",
          hint: "Use alias.coluna e schema.tabela AS alias no FROM; referências entre bancos não são permitidas.",
        });
      }
      if (node.type === "select") {
        for (const from of asArray(node.from)) {
          const item = isRecord(from) ? from : null;
          if (
            !item ||
            item.server != null ||
            item.schema != null ||
            (item.db != null &&
              (!allowSchemaQualifiedTables ||
                typeof item.db !== "string" ||
                !/^[a-z_][a-z0-9_$]*$/i.test(item.db) ||
                typeof item.table !== "string" ||
                !/^[a-z_][a-z0-9_$]*$/i.test(item.table) ||
                typeof item.as !== "string" ||
                !/^[a-z_][a-z0-9_$]*$/i.test(item.as))) ||
            (item.expr != null &&
              !(isRecord(item.expr) && isRecord(item.expr.ast) && item.expr.ast.type === "select"))
          ) {
            throw DomainError.pacote({
              code: ERROR_CODES.SQL_EFEITO_COLATERAL,
              message: "Origem SQL não suportada no pacote.",
              hint: "Use tabelas locais do pacote; acesso externo, funções no FROM e origens qualificadas exigem suporte explícito.",
            });
          }
        }
      }
      const into = isRecord(node.into) ? node.into : null;
      const write = [
        "insert",
        "update",
        "delete",
        "replace",
        "create",
        "drop",
        "alter",
        "call",
        "exec",
      ].includes(String(node.type).toLowerCase());
      if (
        write ||
        (into && (into.expr != null || into.position != null)) ||
        node.for != null ||
        node.locking_read != null
      ) {
        throw DomainError.pacote({
          code: ERROR_CODES.SQL_EFEITO_COLATERAL,
          message: "A consulta contém escrita ou bloqueio explícito.",
          hint: "Use somente SELECT de leitura, sem INTO, DML, DDL ou FOR UPDATE.",
        });
      }
      if (node.type === "function" || node.type === "aggr_func" || node.type === "window_func") {
        const name = functionName(node.name);
        if (dialeto === "mssql" && name === "COUNT_BIG" && node.type === "function") {
          const args = isRecord(node.args) ? node.args : null;
          if (
            !args ||
            !Array.isArray(args.value) ||
            args.value.length !== 1 ||
            node.within_group != null
          ) {
            throw sqlValidationFailure(
              DomainError.pacote({
                code: ERROR_CODES.INVALID_SQL,
                message: "COUNT_BIG exige um argumento de contagem compatível.",
                hint: "Use COUNT_BIG(*) ou uma expressão publicada; não use WITHIN GROUP.",
              }),
              "parser_syntax",
            );
          }
          node.type = "aggr_func";
          node.name = "COUNT_BIG";
          node.args = { expr: (args.value as unknown[])[0] };
          delete node.within_group;
        }
        if (dialeto === "mssql" && ["DATEADD", "DATEDIFF", "DATEDIFF_BIG"].includes(name)) {
          normalizeDateUnit(node.args);
        }
        if (
          !["NOT", "EXISTS"].includes(name) &&
          !SAFE_COMMON_FUNCTIONS.has(name) &&
          !SAFE_DIALECT_FUNCTIONS[dialeto].has(name)
        ) {
          throw DomainError.pacote({
            code: ERROR_CODES.SQL_EFEITO_COLATERAL,
            message: "Função SQL não autorizada para leitura.",
            hint: "Use as funções seguras documentadas no guia do dialeto; UDFs e funções desconhecidas são recusadas.",
          });
        }
      }
      for (const child of Object.values(node)) {
        if (child !== null && typeof child === "object") {
          pending.push({ value: child, depth: entry.depth + 1 });
        }
      }
    } else if (Array.isArray(node)) {
      for (const child of node) {
        pending.push({ value: child, depth: entry.depth + 1 });
      }
    }
  }
};

export const tryParseSelect = (sql: string, dialeto?: Dialeto): SqlAstSelect | null => {
  const order: Dialeto[] = dialeto ? [dialeto] : ["mssql", "postgres"];
  for (const item of order) {
    try {
      return parseSelect(sql, item);
    } catch {
      continue;
    }
  }
  return null;
};

export const collectColumnRefs = (select: SqlAstSelect): readonly SqlAstColumnRef[] => {
  const out: SqlAstColumnRef[] = [];
  const visit = (item: SqlAstSelect): void => {
    for (const coluna of item.colunas) {
      if (coluna.column && coluna.column !== "*") {
        out.push({ table: coluna.table, column: coluna.column });
      }
    }
    for (const join of item.joins) {
      for (const eq of join.equalities) {
        out.push({ table: eq.leftAlias, column: eq.leftColumn });
        out.push({ table: eq.rightAlias, column: eq.rightColumn });
      }
    }
    for (const ref of item.filtroRefs) {
      out.push(ref);
    }
    for (const ref of item.orderByRefs) {
      out.push(ref);
    }
    for (const sub of item.subqueries) {
      visit(sub);
    }
    for (const branch of item.setBranches) {
      visit(branch);
    }
  };
  visit(select);
  return out;
};

/** Refs desta cláusula apenas — sem subqueries nem ramos de UNION. */
export const collectColumnRefsLocal = (select: SqlAstSelect): readonly SqlAstColumnRef[] => {
  if (select.scopeRefs) return select.scopeRefs;
  const out: SqlAstColumnRef[] = [];
  for (const coluna of select.colunas) {
    if (coluna.column && coluna.column !== "*") {
      out.push({ table: coluna.table, column: coluna.column });
    }
  }
  for (const join of select.joins) {
    for (const eq of join.equalities) {
      out.push({ table: eq.leftAlias, column: eq.leftColumn });
      out.push({ table: eq.rightAlias, column: eq.rightColumn });
    }
  }
  for (const ref of select.filtroRefs) {
    out.push(ref);
  }
  for (const ref of select.orderByRefs) {
    out.push(ref);
  }
  return out;
};

export const temOrderByNoSelectExterno = (select: SqlAstSelect): boolean => {
  if (select.temOrderBy) {
    return true;
  }
  let current = select;
  while (current.setBranches[0]) {
    current = current.setBranches[0];
    if (current.temOrderBy) {
      return true;
    }
  }
  return false;
};

export const temLimiteNoSelectExterno = (select: SqlAstSelect): boolean => {
  if (select.temLimite) {
    return true;
  }
  let current = select;
  while (current.setBranches[0]) {
    current = current.setBranches[0];
    if (current.temLimite) {
      return true;
    }
  }
  return false;
};

export const walkSelectTree = (select: SqlAstSelect, visit: (item: SqlAstSelect) => void): void => {
  visit(select);
  for (const sub of select.subqueries) {
    walkSelectTree(sub, visit);
  }
  for (const branch of select.setBranches) {
    walkSelectTree(branch, visit);
  }
};

export const astParaCuradoria = (sql: string, dialeto: Dialeto): unknown => {
  parseSelect(sql, dialeto);
  return tryAstify(sql, parserDatabaseForDialeto(dialeto));
};
