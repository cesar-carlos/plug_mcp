import { scanSql } from "./sql-scan.js";

/**
 * The TransactSQL parser needs parentheses around a concatenated LIKE pattern
 * and cannot parse ESCAPE. Only recognize the literal substring idiom with
 * one named parameter and four fixed replacements. Keep the entire operand
 * visible to the AST. Never use this copy for execution or fingerprints.
 */
export function normalizeParserLikeEscape(sql: string): string {
  if (!/\bESCAPE\b/i.test(sql)) return sql;
  const pattern = new RegExp(
    [
      String.raw`\bLIKE\s+('%'\s*\+\s*(?:REPLACE\s*\(\s*){4}:[a-z_]\w*`,
      String.raw`\s*,\s*'~'\s*,\s*'~~'\s*\)\s*,\s*'%'\s*,\s*'~%'\s*\)`,
      String.raw`\s*,\s*'_'\s*,\s*'~_'\s*\)\s*,\s*'\['\s*,\s*'~\['\s*\)`,
      String.raw`\s*\+\s*'%')\s+ESCAPE\s+'~'`,
      String.raw`(?=\s*(?:\)|;|$|AND\b|OR\b|GROUP\b|ORDER\b|HAVING\b))`,
    ].join(""),
    "iy",
  );
  let start = 0;
  let result = "";
  scanSql(sql, {
    onCode(ch, index) {
      if (index < start || (ch !== "L" && ch !== "l")) return;
      pattern.lastIndex = index;
      const match = pattern.exec(sql);
      if (match) {
        result += sql.slice(start, index) + "LIKE (" + match[1] + ")";
        start = pattern.lastIndex;
      }
    },
  });
  return result + sql.slice(start);
}
