import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { expect, it, afterAll, beforeAll } from "vitest";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import {
  applyPersonaMigrations,
  verifyPersonaMigrations,
} from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import {
  applyOnlineMigration,
  expansionPermit,
} from "../../src/infrastructure/persistence/persona-v2/online-migration.js";
import {
  migrationDirectory,
  readMigrations,
} from "../../src/infrastructure/persistence/persona-v2/migration-package.js";

const base = new URL(personaV2TestDatabaseUrl());
base.pathname = "/postgres";
const admin = new pg.Pool({ connectionString: base.toString() });
const name = "persona_v2_expand_" + randomUUID().replaceAll("-", "") + "_test";
base.pathname = "/" + name;
const url = base.toString();
const db = new pg.Pool({ connectionString: url });
const root = mkdtempSync(join(tmpdir(), "mcp-expand-pg-"));
let created = false;
beforeAll(async () => {
  await admin.query('CREATE DATABASE "' + name + '"');
  created = true;
  await applyPersonaMigrations(url);
});
afterAll(async () => {
  await db.end();
  if (created) await admin.query('DROP DATABASE "' + name + '"');
  await admin.end();
  rmSync(root, { recursive: true, force: true });
});

function stage(dir: string, sql: string) {
  const active = mkdtempSync(join(root, "active-")),
    next = mkdtempSync(join(root, "next-"));
  const files = readMigrations(dir);
  for (const file of files)
    for (const target of [active, next])
      copyFileSync(join(dir, file.filename), join(target, file.filename));
  const file =
    String(Number(files.at(-1)!.filename.slice(0, 4)) + 1).padStart(4, "0") + "_probe.sql";
  mkdirSync(join(active, "expand"));
  writeFileSync(join(active, "expand", file), sql);
  writeFileSync(join(next, file), sql);
  return { active, next, file, permit: expansionPermit(active) };
}

it("checks exact rollback, limits locks, copies in batches and creates a concurrent index without replay", async () => {
  const table = stage(
    migrationDirectory,
    "CREATE TABLE expand_fixture (id integer PRIMARY KEY, original text);",
  );
  const verify = (dir: string) => verifyPersonaMigrations(db, true, dir);
  await verify(table.active);
  await expect(verify(table.next)).rejects.toThrow();
  await expect(applyOnlineMigration(url, "0".repeat(64), table.next)).rejects.toThrow();
  const lock = await db.connect();
  try {
    await lock.query("BEGIN");
    await lock.query("SELECT pg_advisory_xact_lock(19370001)");
    await expect(applyOnlineMigration(url, table.permit, table.next)).rejects.toThrow(
      /indisponível/,
    );
  } finally {
    await lock.query("ROLLBACK");
    lock.release();
  }
  await expect(applyOnlineMigration(url, table.permit, table.next)).resolves.toBe("ddl");
  await verify(table.active);
  await verify(table.next);
  await expect(verifyPersonaMigrations(db, false, table.active)).rejects.toThrow();
  await db.query("INSERT INTO expand_fixture SELECT i, i::text FROM generate_series(1,701) i");
  const column = stage(table.next, "ALTER TABLE expand_fixture ADD COLUMN copied text;");
  const reader = await db.connect();
  try {
    await reader.query("BEGIN");
    await reader.query("SELECT * FROM expand_fixture LIMIT 1");
    await expect(applyOnlineMigration(url, column.permit, column.next)).rejects.toMatchObject({
      code: "55P03",
    });
    await verify(column.active);
    await expect(verify(column.next)).rejects.toThrow();
  } finally {
    await reader.query("ROLLBACK");
    reader.release();
  }
  await expect(applyOnlineMigration(url, column.permit, column.next)).resolves.toBe("ddl");
  await db.query("UPDATE expand_fixture SET copied='preserved' WHERE id=1");
  const batch = stage(
    column.next,
    "UPDATE expand_fixture SET copied = original WHERE copied IS NULL AND original IS NOT NULL;",
  );
  await expect(applyOnlineMigration(url, batch.permit, batch.next)).resolves.toBe("copy");
  expect(
    (await db.query("SELECT count(*)::int AS n FROM expand_fixture WHERE copied=original")).rows,
  ).toEqual([{ n: 700 }]);
  expect((await db.query("SELECT copied FROM expand_fixture WHERE id=1")).rows).toEqual([
    { copied: "preserved" },
  ]);
  const index = stage(batch.next, "CREATE INDEX expand_fixture_idx ON expand_fixture (copied);");
  await expect(applyOnlineMigration(url, index.permit, index.next)).resolves.toBe("index");
  await expect(applyOnlineMigration(url, index.permit, index.next)).resolves.toBe("unchanged");
  expect(
    (
      await db.query(
        "SELECT indisvalid FROM pg_index WHERE indexrelid='expand_fixture_idx'::regclass",
      )
    ).rows,
  ).toEqual([{ indisvalid: true }]);
  await verify(index.active);
  await verify(index.next);
  await expect(verify(batch.active)).rejects.toThrow();
  await db.query("UPDATE _persona_v2_migrations SET checksum='tampered' WHERE filename=$1", [
    index.file,
  ]);
  await expect(verify(index.active)).rejects.toThrow(/Checksum/);
  await expect(applyOnlineMigration(url, index.permit, index.next)).rejects.toThrow(/Checksum/);
});

it.each([59, 60])(
  "0057 aceita somente a expansão revisada até %i, com reversão atômica, bloqueio curto e rollback da aplicação",
  async (last) => {
    const old = mkdtempSync(join(root, "prepared-"));
    const stageDir = join(old, "expand");
    mkdirSync(stageDir);
    const files = readMigrations(migrationDirectory).filter(
      (file) => Number(file.filename.slice(0, 4)) <= last,
    );
    const promoted = mkdtempSync(join(root, "promoted-"));
    for (const file of files) {
      copyFileSync(join(migrationDirectory, file.filename), join(promoted, file.filename));
      copyFileSync(
        join(migrationDirectory, file.filename),
        join(files.indexOf(file) < 57 ? old : stageDir, file.filename),
      );
    }
    const permit = expansionPermit(old);
    const altered = join(stageDir, files[58]!.filename);
    writeFileSync(altered, files[58]!.sql + " ");
    expect(() => expansionPermit(old)).toThrow(/incompatível/);
    writeFileSync(altered, files[58]!.sql);
    const candidate = "persona_v2_pair_" + randomUUID().replaceAll("-", "") + "_test";
    const conn = new URL("/" + candidate, url).toString();
    await admin.query('CREATE DATABASE "' + candidate + '"');
    const pool = new pg.Pool({ connectionString: conn });
    try {
      await pool.query(
        "CREATE TABLE _persona_v2_migrations(filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
      );
      for (const file of files.slice(0, 57)) {
        await pool.query(file.sql);
        await pool.query("INSERT INTO _persona_v2_migrations(filename,checksum) VALUES ($1,$2)", [
          file.filename,
          file.checksum,
        ]);
      }
      await verifyPersonaMigrations(pool, true, old);
      await expect(verifyPersonaMigrations(pool, true, promoted)).rejects.toThrow();
      const apply = () => applyOnlineMigration(conn, permit, promoted);
      const busy = await pool.connect();
      try {
        await busy.query("BEGIN");
        await busy.query("SELECT pg_advisory_xact_lock(19370003)");
        await expect(apply()).rejects.toThrow(/Cofre/);
        await busy.query("ROLLBACK");
        await busy.query("BEGIN");
        await busy.query("LOCK TABLE persona_token IN ROW EXCLUSIVE MODE");
        await expect(apply()).rejects.toMatchObject({ code: "55P03" });
      } finally {
        await busy.query("ROLLBACK");
        busy.release();
      }
      // Force a collision in the second file after executing the first file.
      await pool.query("CREATE TABLE gestao_user_identity_v2(id uuid)");
      await expect(apply()).rejects.toMatchObject({ code: "42P07" });
      expect(
        (await pool.query("SELECT to_regclass('gestao_fonte_client_v2') AS first")).rows[0].first,
      ).toBeNull();
      await verifyPersonaMigrations(pool, true, old);
      await pool.query("DROP TABLE gestao_user_identity_v2");
      await expect(apply()).resolves.toBe("ddl");
      await verifyPersonaMigrations(pool, true, promoted);
      await verifyPersonaMigrations(pool, true, old);
      await expect(verifyPersonaMigrations(pool, false, old)).rejects.toThrow();
      await expect(apply()).resolves.toBe("unchanged");
    } finally {
      await pool.end();
      await admin.query('DROP DATABASE "' + candidate + '"');
    }
  },
  60000,
);
