import { pathToFileURL } from "node:url";
import pg from "pg";
import { loadConfig } from "../../../config/env.js";
import { assertPersonaDeployment } from "../../../config/persona-deployment.js";
import { assertPersonaDatabase } from "./migrate.js";
import {
  readMigrations,
  migrationDirectory,
  approvedExpansion,
  isManagementExpansion,
  classifyExpansion,
  checkLedger,
  schemaDigest,
  type Expansion,
  type MigrationIdentity,
} from "./migration-package.js";

export function expansionPermit(directory = migrationDirectory): string {
  const base = readMigrations(directory);
  const staged = approvedExpansion(base, directory);
  return staged.length ? schemaDigest([...base, ...staged]) : "none";
}

// Identifiers come exclusively from the closed grammar in classifyExpansion.
// Only copy into empty fields. The transition version must already dual-write.
async function backfill(
  client: pg.Client,
  step: Extract<Expansion, { kind: "copy" }>,
): Promise<void> {
  const { table, target, source } = step;
  const eligible = await client.query(
    `SELECT 1 FROM pg_class c
     JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=$2
     JOIN pg_attribute b ON b.attrelid=c.oid AND b.attname=$3
     WHERE c.oid=to_regclass($1) AND c.relkind='r' AND NOT c.relhassubclass
       AND NOT c.relrowsecurity AND NOT c.relhasrules AND NOT a.attnotnull
       AND a.atttypid=b.atttypid AND a.atttypmod=b.atttypmod
       AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal)`,
    [table, target, source],
  );
  if (eligible.rowCount !== 1) throw Error("Cópia exige manutenção.");
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const batch = await client.query(
      `WITH pending AS (SELECT ctid FROM ${table}
        WHERE ${target} IS NULL AND ${source} IS NOT NULL LIMIT 250 FOR UPDATE)
       UPDATE ${table} t SET ${target}=t.${source}
        FROM pending WHERE t.ctid=pending.ctid AND t.${target} IS NULL`,
    );
    if (batch.rowCount === 0) return;
  }
  throw Error("Cópia pendente.");
}

export async function applyOnlineMigration(
  databaseUrl: string,
  permit: string,
  directory = migrationDirectory,
): Promise<string> {
  if (!/^[a-f0-9]{64}$/.test(permit)) throw Error("Expansão não autorizada.");
  const files = readMigrations(directory);
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query(
      "SET search_path TO public; SET lock_timeout='250ms'; SET statement_timeout='5s'",
    );
    // Session scope also fences concurrent index builds and committed batches.
    const lock = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(19370001) AS locked",
    );
    if (!lock.rows[0]?.locked || (await assertPersonaDatabase(client)) !== "persona-v2")
      throw Error("Banco indisponível para expansão.");
    const ledger = async (): Promise<MigrationIdentity[]> =>
      (
        await client.query<MigrationIdentity>(
          "SELECT filename,checksum FROM _persona_v2_migrations",
        )
      ).rows;
    const applied = await ledger();
    if (files.length === applied.length) {
      checkLedger(applied, files);
      return "unchanged";
    }
    const last = files.at(-1);
    if (!last || schemaDigest(files) !== permit)
      throw Error("Expansão não corresponde à versão ativa.");
    if (applied.length === 57 && isManagementExpansion(files)) {
      const baseline = files.slice(0, 57);
      checkLedger(applied, baseline);
      await client.query("BEGIN");
      try {
        // Refuse immediately if a vault operator or a writer already owns a
        // conflicting lock. All new indexes are built on empty, private tables.
        const rotation = await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_xact_lock(19370003) AS locked",
        );
        if (!rotation.rows[0]?.locked) throw Error("Cofre ocupado.");
        await client.query(
          "SET LOCAL lock_timeout='50ms'; SET LOCAL statement_timeout='1s'; SET LOCAL idle_in_transaction_session_timeout='3s'",
        );
        await client.query("LOCK TABLE persona_vault_rotation_v2 IN ACCESS EXCLUSIVE MODE NOWAIT");
        await client.query("LOCK TABLE persona,persona_token IN SHARE ROW EXCLUSIVE MODE NOWAIT");
        checkLedger(await ledger(), baseline);
        for (const file of files.slice(57)) {
          await client.query(file.sql);
          await client.query(
            "INSERT INTO _persona_v2_migrations(filename,checksum) VALUES ($1,$2)",
            [file.filename, file.checksum],
          );
        }
        checkLedger(await ledger(), files);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
      return "ddl";
    }
    const base = files.slice(0, -1);
    checkLedger(applied, base);
    const step = classifyExpansion(last.sql, base);
    // Do not retry, drop or implicitly adopt an index after an interrupted build.
    if (step.kind === "index") {
      await client.query("SET statement_timeout='120s'");
      await client.query(step.sql);
      await client.query("SET statement_timeout='5s'");
    } else if (step.kind === "copy") {
      await backfill(client, step);
    }
    await client.query("BEGIN");
    try {
      checkLedger(await ledger(), base);
      if (step.kind === "ddl") await client.query(step.sql);
      await client.query("INSERT INTO _persona_v2_migrations(filename,checksum) VALUES ($1,$2)", [
        last.filename,
        last.checksum,
      ]);
      checkLedger(await ledger(), files);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    return step.kind;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const config = loadConfig();
    assertPersonaDeployment(config);
    if (
      config.PERSONA_V2_DEPLOYMENT !== "test-server" ||
      !config.DATABASE_URL ||
      process.argv.length !== 3
    )
      throw Error("Destino recusado.");
    if (process.argv[2] === "plan") process.stdout.write(expansionPermit());
    else if (process.argv[2] === "apply")
      process.stdout.write(
        await applyOnlineMigration(config.DATABASE_URL, process.env.PERSONA_V2_EXPANSION ?? ""),
      );
    else throw Error("Comando recusado.");
  } catch {
    console.error(
      "Expansão interrompida. Inspecione a versão ativa e o banco antes de prosseguir.",
    );
    process.exitCode = 1;
  }
}
