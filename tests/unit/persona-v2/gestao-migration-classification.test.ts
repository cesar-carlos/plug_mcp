import { it, expect } from "vitest";
import {
  classifyExpansion,
  readMigrations,
} from "../../../src/infrastructure/persistence/persona-v2/migration-package.js";
import {
  GESTAO_MIGRATION_INSTRUCTIONS,
  classifyGestaoExpandSql,
} from "../../../src/infrastructure/persistence/persona-v2/gestao-migration-classification.js";

it("classifica cada instrução de gestão e só admite expansão online na gramática fechada", () => {
  const files = readMigrations().map((file) => file.filename);
  expect(files).toContain("0058_gestao_stage2.sql");
  expect(files).toContain("0059_gestao_stage3.sql");
  expect(new Set(GESTAO_MIGRATION_INSTRUCTIONS.map((item) => item.file))).toEqual(
    new Set(["0058_gestao_stage2.sql", "0059_gestao_stage3.sql", "0060_gestao_action.sql"]),
  );
  for (const item of GESTAO_MIGRATION_INSTRUCTIONS) {
    if (item.kind === "online_expand") {
      expect(item.expandSql).toBeTruthy();
      expect(classifyGestaoExpandSql(item.expandSql!)).toBe("online_expand");
      expect(classifyExpansion(item.expandSql!, []).kind).toMatch(/ddl|index/);
    } else {
      expect(item.reason.length).toBeGreaterThan(10);
      if (item.expandSql) {
        expect(classifyGestaoExpandSql(item.expandSql)).toBe("online_expand");
      }
    }
  }
  expect(() =>
    classifyExpansion(
      "CREATE TABLE x (id uuid PRIMARY KEY, owner uuid REFERENCES persona(id));",
      [],
    ),
  ).toThrow(/manutenção/);
  expect(() =>
    classifyExpansion(
      "ALTER TABLE persona_vault_rotation_v2 ADD CHECK(table_index BETWEEN 0 AND 16);",
      [],
    ),
  ).toThrow(/manutenção/);
});
