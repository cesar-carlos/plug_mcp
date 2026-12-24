import { it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  approvedExpansion,
  isManagementExpansion,
  readMigrations,
  schemaDigest,
} from "../../../src/infrastructure/persistence/persona-v2/migration-package.js";
import { expansionPermit } from "../../../src/infrastructure/persistence/persona-v2/online-migration.js";
it("limita a transição de gestão a uma base exata e pacotes imutáveis até 0059 ou 0060", () => {
  const active = readMigrations();
  const complete = [...active, ...approvedExpansion(active)].slice(0, 60);
  expect(isManagementExpansion(complete)).toBe(true);
  const last = complete[59]!;
  expect(isManagementExpansion([...complete.slice(0, 59), { ...last, checksum: "other" }])).toBe(
    false,
  );
  const files = [...active, ...approvedExpansion(active)].slice(0, 59);
  expect(isManagementExpansion(files)).toBe(true);
  const root = mkdtempSync(join(tmpdir(), "gestao-pair-"));
  try {
    const stage = join(root, "expand");
    mkdirSync(stage);
    for (const [index, file] of files.entries())
      writeFileSync(join(index < 57 ? root : stage, file.filename), file.sql);
    expect(expansionPermit(root)).toBe(schemaDigest(files));
    const prior = files[0]!;
    writeFileSync(join(root, prior.filename), prior.sql + " ");
    expect(() => expansionPermit(root)).toThrow();
    writeFileSync(join(root, prior.filename), prior.sql);
    const first = files[57]!;
    writeFileSync(join(stage, first.filename), first.sql + " ");
    expect(() => expansionPermit(root)).toThrow();
    writeFileSync(join(stage, first.filename), first.sql);
    writeFileSync(join(stage, "0060_unknown.sql"), "SELECT 1;");
    expect(() => expansionPermit(root)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
