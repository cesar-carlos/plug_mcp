import type pg from "pg";
import {
  emptyEphemeralCleanupCounts,
  type EphemeralCleanupCounts,
  type PersonaEphemeralWorkerPort,
} from "../../../domain/ports/persona-ephemeral-worker.port.js";
import {
  EPHEMERAL_CLEANUP_BATCH_SIZE,
  EPHEMERAL_WORKER_LEASE_MS,
} from "../../../application/persona-v2/ephemeral-worker.js";
import { claimWorkerLease } from "./worker-lease.js";

export interface EphemeralOauthFamily {
  readonly grantTable: "oauth_concessao_v2" | "gestao_token_grant_v2";
  readonly recordGrantColumn: "concessao_id" | "grant_id";
  readonly recordOwnerColumn: "persona_id" | "user_id";
  readonly grantOwnerColumn: "persona_id" | "user_id";
}

export interface EphemeralExpiryTable {
  readonly key: keyof Omit<EphemeralCleanupCounts, "reviewBindings" | "outboxMetadata">;
  readonly table: string;
  readonly id: string;
  readonly family?: EphemeralOauthFamily;
}

// Closed internal inventory: neither table names nor predicates come from consumers.
export const EPHEMERAL_EXPIRY_TABLES: readonly EphemeralExpiryTable[] = [
  { key: "setups", table: "setup_v2", id: "code_hash" },
  {
    key: "oauthRecords",
    table: "oauth_registro_v2",
    id: "id_hash",
    family: {
      grantTable: "oauth_concessao_v2",
      recordGrantColumn: "concessao_id",
      recordOwnerColumn: "persona_id",
      grantOwnerColumn: "persona_id",
    },
  },
  { key: "publicationPreviews", table: "publicacao_preview_v2", id: "hash" },
  { key: "structurePreviews", table: "structure_preview_v2", id: "hash" },
  { key: "physicalPreviews", table: "physical_profile_preview_v2", id: "hash" },
  { key: "knowledgeCurationPreviews", table: "knowledge_curation_preview_v2", id: "hash" },
  { key: "physicalCurationPreviews", table: "physical_curation_preview_v2", id: "hash" },
  { key: "interactionTexts", table: "interaction_error_text_v2", id: "id" },
  { key: "attachments", table: "persona_attachment_v2", id: "handle_hash" },
  { key: "gestaoPreviews", table: "gestao_fonte_preview_v2", id: "id" },
  {
    key: "gestaoUserOauthRecords",
    table: "gestao_user_oauth_v2",
    id: "id_hash",
    family: {
      grantTable: "gestao_token_grant_v2",
      recordGrantColumn: "grant_id",
      recordOwnerColumn: "user_id",
      grantOwnerColumn: "user_id",
    },
  },
];

/** Bound OAuth rows stay until both record and grant `expires_at` pass; `consumed_at` is not a TTL. */
export function ephemeralOauthFamilyGuardSql(table: string, family: EphemeralOauthFamily): string {
  return `AND (${family.recordGrantColumn} IS NULL OR EXISTS
                (SELECT 1 FROM ${family.grantTable} g WHERE g.${family.grantOwnerColumn}=${table}.${family.recordOwnerColumn}
                 AND g.id=${table}.${family.recordGrantColumn} AND g.expires_at<=LEAST($1::timestamptz,clock_timestamp())))`;
}

export class PostgresPersonaEphemeralWorker implements PersonaEphemeralWorkerPort {
  constructor(private readonly pool: pg.Pool) {}

  async claim(owner: string, now: Date, leaseUntil: Date): Promise<boolean> {
    return claimWorkerLease(this.pool, {
      table: "persona_ephemeral_worker_lease_v2",
      name: "ephemeral-cleanup",
      owner,
      now,
      until: leaseUntil,
      maxDurationMs: EPHEMERAL_WORKER_LEASE_MS,
    });
  }

  async release(owner: string): Promise<void> {
    await this.pool.query(
      "DELETE FROM persona_ephemeral_worker_lease_v2 WHERE name='ephemeral-cleanup' AND owner=$1",
      [owner],
    );
  }

  async process(owner: string, now: Date): Promise<EphemeralCleanupCounts> {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      if (
        (
          await db.query(
            "SELECT name FROM persona_ephemeral_worker_lease_v2 WHERE name='ephemeral-cleanup' AND owner=$1 AND expires_at>clock_timestamp() FOR UPDATE",
            [owner],
          )
        ).rowCount !== 1
      ) {
        throw new Error("Ephemeral worker lease expired.");
      }
      const counts = emptyEphemeralCleanupCounts();
      for (const { key, table, id, family } of EPHEMERAL_EXPIRY_TABLES) {
        // Spent codes/refresh tokens still identify an active family after their own expiry.
        const familyGuard = family ? ephemeralOauthFamilyGuardSql(table, family) : "";
        const result = await db.query(
          `DELETE FROM ${table} WHERE ${id} IN
           (SELECT ${id} FROM ${table} WHERE expires_at<=LEAST($1::timestamptz,clock_timestamp())
            ${familyGuard}
            ORDER BY expires_at,${id} LIMIT $2 FOR UPDATE SKIP LOCKED)`,
          [now, EPHEMERAL_CLEANUP_BATCH_SIZE],
        );
        counts[key] = result.rowCount ?? 0;
      }
      const bindings = await db.query(
        `DELETE FROM knowledge_review_preview_v2 WHERE hash IN
         (SELECT r.hash FROM knowledge_review_preview_v2 r
          WHERE NOT EXISTS(SELECT 1 FROM publicacao_preview_v2 p WHERE p.hash=r.hash)
            AND NOT EXISTS(SELECT 1 FROM structure_preview_v2 p WHERE p.hash=r.hash)
            AND NOT EXISTS(SELECT 1 FROM physical_profile_preview_v2 p WHERE p.hash=r.hash)
          ORDER BY r.hash LIMIT $1 FOR UPDATE OF r SKIP LOCKED)`,
        [EPHEMERAL_CLEANUP_BATCH_SIZE],
      );
      counts.reviewBindings = bindings.rowCount ?? 0;
      const notifications = await db.query(
        `UPDATE outbox_v2 SET metadata='{}',destino_enc=NULL,segredo_enc=NULL,
          metadata_removed_at=clock_timestamp()
         WHERE id IN (SELECT id FROM outbox_v2
          WHERE notification_version IS NOT NULL AND estado<>'pendente'
           AND metadata_removed_at IS NULL
           AND terminal_recorded_at<=clock_timestamp()-interval '90 days'
          ORDER BY terminal_recorded_at,id LIMIT $1 FOR UPDATE SKIP LOCKED)`,
        [EPHEMERAL_CLEANUP_BATCH_SIZE],
      );
      counts.outboxMetadata = notifications.rowCount ?? 0;
      if (
        (
          await db.query(
            "SELECT name FROM persona_ephemeral_worker_lease_v2 WHERE name='ephemeral-cleanup' AND owner=$1 AND expires_at>clock_timestamp()",
            [owner],
          )
        ).rowCount !== 1
      ) {
        throw new Error("Ephemeral worker lease expired before commit.");
      }
      await db.query("COMMIT");
      return counts;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
}
