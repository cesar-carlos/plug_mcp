import { mkdtempDisposable, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  approvedExpansion,
  migrationDirectory,
  readMigrations,
} from "../../src/infrastructure/persistence/persona-v2/migration-package.js";
import {
  applyOnlineMigration,
  expansionPermit,
} from "../../src/infrastructure/persistence/persona-v2/online-migration.js";

/** Promote only this exact prepared expansion in the disposable database. */
export async function expandQualityFixture(url: string): Promise<void> {
  const db = new URL(url);
  if (!/^\/[a-z0-9_]+_test$/.test(db.pathname) || process.env.NODE_ENV !== "test")
    throw new Error("Use a test database");
  const name = "0061_ai_quality.sql";
  const files = readMigrations();
  if (files.some((f) => f.filename === name)) return;
  const staged = approvedExpansion(files);
  if (staged.length !== 1 || staged[0]?.filename !== name)
    throw new Error("Unexpected staged migration");
  await using next = await mkdtempDisposable(join(tmpdir(), "se7e-ai-quality-"));
  for (const file of files)
    await copyFile(join(migrationDirectory, file.filename), join(next.path, file.filename));
  await copyFile(join(migrationDirectory, "expand", name), join(next.path, name));
  const result = await applyOnlineMigration(url, expansionPermit(), next.path);
  if (result !== "ddl") throw new Error("Expected isolated expansion");
}
