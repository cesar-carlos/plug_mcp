import { createHash } from "node:crypto";
import pg from "pg";
import { z } from "zod";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { verifyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import { PostgresQualityStore } from "../../src/infrastructure/persistence/persona-v2/ai-quality.js";
import { projectQualityReport } from "../../src/application/persona-v2/quality-report.js";
import { personaEvaluationManifestSchema } from "../../tests/evaluation/persona-v2-contract.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** Explicit operator-only sink for the just-computed report. No HTTP upload or file import. */
export async function saveOperatorReport(raw: unknown, manifestInput: unknown): Promise<void> {
  if (
    process.env.PERSONA_AI_EVAL_ENABLED !== "true" ||
    process.env.PERSONA_AI_SAVE_REPORT !== "true" ||
    process.env.NODE_ENV !== "test"
  )
    throw new Error("Isolated operator required");
  const url = new URL(personaV2TestDatabaseUrl());
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  if (url.hostname !== "127.0.0.1" || url.search || url.hash)
    throw new Error("Local fixture required");
  const runId = z.uuid().parse(process.env.PERSONA_AI_RUN_ID);
  const personaId = z.uuid().parse(process.env.PERSONA_AI_PERSONA_ID);
  const revision = z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(Number)
    .optional()
    .parse(process.env.PERSONA_AI_CASE_REVISION);
  const manifest = personaEvaluationManifestSchema.parse(manifestInput);
  if (manifest.datasetAuthorization !== "synthetic") throw new Error("Synthetic dataset required");
  const run = projectQualityReport(raw, {
    runId,
    personaId,
    hash,
    recordedAt: new Date().toISOString(),
    datasetHash: hash(JSON.stringify(manifest.cases)),
    candidate: manifest.candidate,
    cases: manifest.cases,
    trials: manifest.trials ?? 1,
  });
  const pool = new pg.Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const db = await pool.connect();
    try {
      await verifyPersonaMigrations(db, true);
      await db.query("BEGIN");
      await db.query("SET LOCAL lock_timeout='3s'");
      const owner = (
        await db.query<{ responsavel_id: string }>(
          "SELECT responsavel_id FROM persona WHERE id=$1 AND ativa FOR UPDATE",
          [personaId],
        )
      ).rows[0]?.responsavel_id;
      if (!owner) throw new Error("Inactive persona");
      const store = new PostgresQualityStore(db);
      if (revision !== undefined) {
        const version = await store.cases(personaId, owner, revision);
        const selected = version?.cases.filter((item) => item.selected);
        if (
          selected?.length !== manifest.cases.length ||
          !selected.every((entry, i) => {
            const actual = manifest.cases[i]!;
            return (
              actual.id === entry.id &&
              actual.question === entry.question &&
              actual.group === entry.group
            );
          })
        )
          throw new Error("Editorial set mismatch");
        if (run.comparisonKey)
          run.comparisonKey = hash(JSON.stringify([run.comparisonKey, revision, selected]));
      }
      await store.appendRun(personaId, owner, run);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  } finally {
    await pool.end();
  }
}
