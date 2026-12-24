import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const migrationDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../migrations/persona-v2",
);
export interface MigrationIdentity {
  filename: string;
  checksum: string;
}
export interface Migration extends MigrationIdentity {
  sql: string;
}
export function readMigrations(directory = migrationDirectory): Migration[] {
  return readdirSync(directory)
    .filter((file) => /^\d{4}_.+\.sql$/.test(file))
    .sort()
    .map((filename) => {
      const sql = readFileSync(path.join(directory, filename), "utf8");
      return { filename, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    });
}

export function schemaDigest(migrations: MigrationIdentity[]): string {
  return createHash("sha256")
    .update(JSON.stringify(migrations.map(({ filename, checksum }) => [filename, checksum])))
    .digest("hex");
}

export function checkLedger(applied: MigrationIdentity[], files: MigrationIdentity[]): void {
  const rows = new Map(applied.map((row) => [row.filename, row.checksum]));
  if (applied.length !== files.length || files.some((file) => !rows.has(file.filename)))
    throw new Error(
      "Migrações persona-v2 incompletas ou incompatíveis; inicialização recusada sem alteração.",
    );
  if (files.some((file) => rows.get(file.filename) !== file.checksum))
    throw new Error(
      "Checksum de migração persona-v2 incompatível; inicialização recusada sem alteração.",
    );
}

// One reviewed statement. No defaults, constraints on existing rows, expressions,
// arbitrary DML, multiple statements or user-supplied identifiers from the CLI.
const id = "[a-z][a-z0-9_]{0,62}";
const type = "(?:uuid|text|integer|bigint|boolean|timestamptz|jsonb|date|numeric)";
const field = id + " " + type;
const addColumn = new RegExp("^ALTER TABLE (" + id + ") ADD COLUMN (" + id + ") " + type + ";$");
const newTable = new RegExp(
  "^CREATE TABLE " +
    id +
    " \\(" +
    field +
    " PRIMARY KEY(?:, " +
    field +
    "(?: NOT NULL)?){0,63}\\);$",
);
const newIndex = new RegExp(
  "^CREATE INDEX " + id + " ON " + id + " \\(" + id + "(?:, " + id + "){0,15}\\);$",
);
const copyColumn = new RegExp(
  "^UPDATE (" + id + ") SET (" + id + ") = (" + id + ") WHERE \\2 IS NULL AND \\3 IS NOT NULL;$",
);

export type Expansion =
  | { kind: "ddl" | "index"; sql: string }
  | { kind: "copy"; table: string; target: string; source: string };

export function classifyExpansion(sql: string, prior: Migration[]): Expansion {
  const statement = sql.trim().replace(/[ \t\r\n]+/g, " ");
  if (newTable.test(statement) || addColumn.test(statement)) return { kind: "ddl", sql: statement };
  if (newIndex.test(statement))
    return { kind: "index", sql: statement.replace("CREATE INDEX ", "CREATE INDEX CONCURRENTLY ") };
  const [, table, target, source] = copyColumn.exec(statement) ?? [];
  if (
    table &&
    target &&
    source &&
    target !== source &&
    prior.some((file) => {
      const match = addColumn.exec(file.sql.trim().replace(/[ \t\r\n]+/g, " "));
      return match?.[1] === table && match[2] === target;
    })
  )
    return { kind: "copy", table, target, source };
  throw new Error("Migração exige manutenção separada.");
}

// The running release can pre-authorize only its exact successor. Nothing
// staged here is included in the regular bootstrap/migration loop.
export function stagedExpansion(
  base: Migration[],
  directory = migrationDirectory,
): Migration | undefined {
  const stage = path.join(directory, "expand");
  if (!existsSync(stage)) return undefined;
  const items = readdirSync(stage, { withFileTypes: true });
  const item = items[0];
  const next = Number(base.at(-1)?.filename.slice(0, 4)) + 1;
  if (
    items.length !== 1 ||
    !item?.isFile() ||
    !/^\d{4}_[a-z0-9_]+\.sql$/.test(item.name) ||
    Number(item.name.slice(0, 4)) !== next
  )
    throw new Error("Expansão persona-v2 inválida.");
  const file = readMigrations(stage)[0]!;
  classifyExpansion(file.sql, base);
  return file;
}

// This is one reviewed transaction over a specific baseline, never a generic
// multi-statement escape hatch. Digests bind every preceding name and SQL byte.
const beforeManagement = "0563a6adad9e31d73f353d2af71579654fc9ef2de4f9f2d56a37a10899b76893";
const afterManagement = "cd9d6fc14aa83a030ff8e96d1983150962b374539c88f75511039b986fbbb3f0";

export function isManagementExpansion(files: Migration[]): boolean {
  return (
    (files.length === 59 ||
      (files.length === 60 &&
        schemaDigest(files) ===
          "ec2d5cbb73c2fc5559d62872d390db4617896e6d76bf45baba1918c53b567cc7")) &&
    schemaDigest(files.slice(0, 59)) === afterManagement &&
    schemaDigest(files.slice(0, 57)) === beforeManagement
  );
}

export function approvedExpansion(base: Migration[], directory = migrationDirectory): Migration[] {
  const stage = path.join(directory, "expand");
  if (existsSync(stage)) {
    const items = readdirSync(stage, { withFileTypes: true });
    if (
      base.length === 57 &&
      (items.length === 2 || items.length === 3) &&
      items.every((item) => item.isFile())
    ) {
      const pair = readMigrations(stage);
      if (pair.length !== items.length || !isManagementExpansion([...base, ...pair]))
        throw Error("Expansão de gestão incompatível.");
      return pair;
    }
  }
  const single = stagedExpansion(base, directory);
  return single ? [single] : [];
}
