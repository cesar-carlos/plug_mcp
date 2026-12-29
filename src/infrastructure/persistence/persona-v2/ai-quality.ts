import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  caseRevision,
  saveQualityCases,
  type AIQualityView,
  type CaseRevision,
  type QualityStore,
} from "../../../domain/persona-v2/ai-quality.js";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import {
  qualityView,
  storedQualityRun,
  type QualityRun,
} from "../../../application/persona-v2/quality-report.js";

/** All operations run under the repository's persona lock. Only the offline writer appends reports. */
export class PostgresQualityStore implements QualityStore {
  constructor(private readonly client: pg.PoolClient) {}

  private async available() {
    const check = await this.client.query(
      "SELECT 1 FROM _persona_v2_migrations WHERE filename='0061_ai_quality.sql' AND to_regclass('public.persona_ai_quality_v2') IS NOT NULL",
    );
    if (!check.rowCount)
      throw new PersonaV2Error(
        "CAPABILITY_UNAVAILABLE",
        "Qualidade da IA aguarda a expansão 0061.",
      );
  }

  async view(personaId: string, ownerId: string): Promise<AIQualityView> {
    await this.available();
    const versions = await this.client.query<{ payload: unknown }>(
      "SELECT payload FROM persona_ai_quality_v2 WHERE persona_id=$1 AND owner_id=$2 AND kind='run' ORDER BY revision DESC LIMIT 2",
      [personaId, ownerId],
    );
    return qualityView(
      personaId,
      versions.rows.map((row) => storedQualityRun.parse(row.payload)),
    );
  }

  async cases(personaId: string, ownerId: string, revision?: number): Promise<CaseRevision | null> {
    await this.available();
    const rows = await this.client.query<{ payload: unknown }>(
      "SELECT payload FROM persona_ai_quality_v2 WHERE persona_id=$1 AND owner_id=$2 AND kind='cases' AND ($3::integer IS NULL OR revision=$3) ORDER BY revision DESC LIMIT 1",
      [personaId, ownerId, revision ?? null],
    );
    if (!rows.rows.length && revision !== undefined)
      throw new PersonaV2Error("OPERATION_CONFLICT", "Revisão indisponível.");
    return rows.rows[0] ? caseRevision.parse(rows.rows[0].payload) : null;
  }

  async saveCases(personaId: string, ownerId: string, raw: unknown): Promise<CaseRevision> {
    const { expectedRevision, cases } = saveQualityCases.parse(raw);
    const previous = await this.cases(personaId, ownerId);
    if ((previous?.revision ?? 0) !== expectedRevision)
      throw new PersonaV2Error(
        "OPERATION_CONFLICT",
        "A lista foi alterada. Recarregue antes de revisar.",
      );
    const next = { cases, revision: expectedRevision + 1, recordedAt: new Date().toISOString() };
    await this.client.query(
      "INSERT INTO persona_ai_quality_v2 (id,persona_id,owner_id,kind,revision,payload,recorded_at) VALUES($1,$2,$3,'cases',$4,$5,$6)",
      [randomUUID(), personaId, ownerId, next.revision, next, next.recordedAt],
    );
    return next;
  }

  async appendRun(personaId: string, ownerId: string, raw: QualityRun): Promise<void> {
    await this.available();
    const run = storedQualityRun.parse(raw);
    await this.client.query(
      "INSERT INTO persona_ai_quality_v2 (id,persona_id,owner_id,kind,revision,payload,recorded_at) SELECT $1,$2,$3,'run',COALESCE(MAX(revision),0)+1,$4,$5 FROM persona_ai_quality_v2 WHERE persona_id=$2 AND owner_id=$3 AND kind='run'",
      [run.summary.runId, personaId, ownerId, run, run.summary.recordedAt],
    );
  }
}
