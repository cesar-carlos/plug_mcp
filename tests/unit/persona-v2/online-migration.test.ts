import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import {
  classifyExpansion,
  readMigrations,
  stagedExpansion,
  schemaDigest,
  checkLedger,
} from "../../../src/infrastructure/persistence/persona-v2/migration-package.js";
import { expansionPermit } from "../../../src/infrastructure/persistence/persona-v2/online-migration.js";

it.each([
  "DROP TABLE persona;",
  "ALTER TABLE persona RENAME COLUMN id TO uid;",
  "ALTER TABLE persona ADD COLUMN amount integer DEFAULT 0;",
  "ALTER TABLE persona ADD COLUMN amount integer NOT NULL;",
  "ALTER TABLE persona ADD COLUMN x text; COMMIT;",
  "CREATE TABLE x (id uuid PRIMARY KEY, owner uuid REFERENCES persona(id));",
  "CREATE UNIQUE INDEX owner_idx ON persona (id);",
  "CREATE INDEX owner_idx ON persona (lower(nome));",
  "UPDATE persona SET nome = id WHERE nome IS NULL AND id IS NOT NULL;",
  "DELETE FROM persona;",
])("keeps incompatible or unclassified SQL offline: %s", (sql) => {
  expect(() => classifyExpansion(sql, [])).toThrow(/manutenção/);
});
it("requires a single reviewed successor and binds every filename and byte", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-expand-"));
  try {
    const stage = join(dir, "expand");
    writeFileSync(join(dir, "0001_base.sql"), "fixture");
    const base = readMigrations(dir);
    expect(expansionPermit(dir)).toBe("none");
    mkdirSync(stage);
    const sql = "ALTER TABLE fixture ADD COLUMN info text;";
    const file = join(stage, "0002_add.sql");
    writeFileSync(file, sql);
    const planned = stagedExpansion(base, dir)!;
    expect(expansionPermit(dir)).toBe(schemaDigest([...base, planned]));
    const permit = expansionPermit(dir);
    writeFileSync(file, sql + "\n");
    expect(expansionPermit(dir)).not.toBe(permit);
    expect(() => checkLedger([planned], base)).toThrow();
    writeFileSync(join(stage, "0003_other.sql"), sql);
    expect(() => expansionPermit(dir)).toThrow();
    rmSync(file);
    expect(() => expansionPermit(dir)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
