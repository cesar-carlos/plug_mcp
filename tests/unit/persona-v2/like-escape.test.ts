import { expect, it } from "vitest";
import { validateSourceSql } from "../../../src/application/persona-v2/source-sql.js";
import { parseEscopoSkill } from "../../../src/domain/entities/escopo.js";
import { normalizeParserLikeEscape } from "../../../src/application/use-cases/shared/sql-parser-like-escape.js";
import { parseSelect } from "../../../src/application/use-cases/shared/sql-ast.js";

const scope = parseEscopoSkill({
  tabelas: ["items"],
  colunasPorTabela: { items: ["id", "label"] },
});
const filter =
  "i.label LIKE '%' +\n REPLACE(REPLACE(REPLACE(REPLACE(:term, '~', '~~'), '%', '~%'), '_', '~_'), '[', '~[') + '%' ESCAPE '~'";
const sql = "SELECT i.id FROM items i WHERE (:term IS NULL OR " + filter + ") ORDER BY id";

it("parses literal contains filters in the MSSQL analysis copy only", () => {
  for (const text of [sql, sql.replace(filter, filter + " OR " + filter.toLowerCase())]) {
    const ast = validateSourceSql(text, "mssql", scope, { page: 1, pageSize: 30 });
    expect(ast.sql).toBe(text);
    expect(ast.filtroRefs).toContainEqual({ table: "i", column: "label" });
    expect(ast.orderByRefs).toEqual([{ table: null, column: "id" }]);
  }
});

it("leaves comments, quoted content and unsupported patterns intact", () => {
  for (const text of [
    "-- " + filter.replace("\n", " ") + "\n",
    "/* " + filter + " */",
    '"' + filter + '"',
    "[" + filter + "]",
    "'" + filter.replaceAll("'", "''") + "'",
    filter.replace("ESCAPE '~'", "ESCAPE :character"),
    filter.replace("ESCAPE '~'", "ESCAPE '~' + i.label"),
    filter.replace(":term", "i.label"),
  ]) {
    expect(normalizeParserLikeEscape(text)).toBe(text);
  }
});

it("keeps scope checks, other dialects and unsupported expressions closed", () => {
  for (const text of [
    sql.replace("i.label", "i.privatefield"),
    sql.replace(") ORDER", " OR i.privatefield = 1) ORDER"),
  ]) {
    expect(() => validateSourceSql(text, "mssql", scope)).toThrow(
      expect.objectContaining({ code: "COLUNA_FORA_DO_ESCOPO" }),
    );
  }
  for (const text of [
    sql.replace("ESCAPE '~'", "ESCAPE i.label"),
    sql.replace("ESCAPE '~'", "ESCAPE '~' + i.label"),
    sql.replace(":term,", "i.privatefield,"),
    sql.replace("REPLACE(", "dbo.REPLACE("),
    sql + "; DELETE FROM items",
  ]) {
    expect(() => validateSourceSql(text, "mssql", scope)).toThrow();
  }
  expect(() => parseSelect(sql, "sybase")).toThrow();
});
