import type { PersonaTransaction } from "../../../domain/ports/persona-v2.port.js";
import type pg from "pg";
import type { CryptoPort } from "../../../domain/ports/crypto.port.js";
import { z } from "zod";
import type {
  GestaoFonteStore,
  GestaoFonteCadastroStore,
} from "../../../domain/ports/gestao-fonte.port.js";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import {
  gestaoFontePreviewContextSchema,
  type GestaoFonteAttempt,
  type GestaoFonteAttemptState,
  type GestaoFonteClient,
  type GestaoFontePreview,
  type GestaoFontePreviewContext,
} from "../../../domain/persona-v2/gestao-persistence.js";

interface PreviewRow {
  id: string;
  persona_id: string;
  owner_id: string;
  attempt_id: string;
  hub_origin: string;
  source_client_id: string;
  revision: number;
  contexto_enc: string;
  expires_at: Date;
  consumed_at: Date | null;
  cancelled_at: Date | null;
}
interface AttemptRow {
  attempt_id: string;
  persona_id: string;
  owner_id: string;
  fonte_id: string | null;
  content_hash: string;
  state: GestaoFonteAttemptState;
  resultado: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}
interface ClientRow {
  fonte_id: string;
  persona_id: string;
  hub_origin: string;
  hub_client_id: string;
  identity_revision: number;
  verified_at: Date;
}

const requireCrypto = (crypto: CryptoPort | undefined): CryptoPort => {
  if (!crypto) throw new Error("Security keyring required");
  return crypto;
};

const storedContext = gestaoFontePreviewContextSchema.extend({
  secretEnvelope: z.string().optional(),
});
const readEnvelope = (row: PreviewRow, crypto: CryptoPort) =>
  storedContext.parse(JSON.parse(crypto.decrypt(row.contexto_enc)));
const publicContext = (row: PreviewRow, crypto: CryptoPort): GestaoFontePreviewContext => {
  const context = readEnvelope(row, crypto);
  delete context.secretEnvelope;
  return context;
};
const previewFrom = (row: PreviewRow, crypto: CryptoPort): GestaoFontePreview => ({
  id: row.id,
  personaId: row.persona_id,
  ownerId: row.owner_id,
  attemptId: row.attempt_id,
  hubOrigin: row.hub_origin,
  sourceClientId: row.source_client_id,
  revision: row.revision,
  context: publicContext(row, crypto),
  expiresAt: row.expires_at,
  consumedAt: row.consumed_at,
  cancelledAt: row.cancelled_at,
});

const attemptFrom = (row: AttemptRow): GestaoFonteAttempt => ({
  attemptId: row.attempt_id,
  personaId: row.persona_id,
  ownerId: row.owner_id,
  fonteId: row.fonte_id,
  contentHash: row.content_hash,
  state: row.state,
  resultado: row.resultado,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const clientFrom = (row: ClientRow): GestaoFonteClient => ({
  fonteId: row.fonte_id,
  personaId: row.persona_id,
  hubOrigin: row.hub_origin,
  hubClientId: row.hub_client_id,
  identityRevision: row.identity_revision,
  verifiedAt: row.verified_at,
});

export class PostgresGestaoFonteStore implements GestaoFonteCadastroStore {
  constructor(
    private readonly db: pg.PoolClient,
    private readonly tx: Pick<
      PersonaTransaction,
      "setAdministrativeActor" | "physicalSource" | "addSource" | "findPersona" | "listSources"
    >,
    private readonly crypto?: CryptoPort,
  ) {}

  async savePreview(input: {
    id: string;
    personaId: string;
    ownerId: string;
    attemptId: string;
    hubOrigin: string;
    sourceClientId: string;
    revision: number;
    context: GestaoFontePreviewContext;
    secretCipher?: string;
    expiresAt: Date;
  }): Promise<void> {
    const crypto = requireCrypto(this.crypto);
    const context = gestaoFontePreviewContextSchema.parse(input.context);
    if (
      context.personaId !== input.personaId ||
      context.ownerId !== input.ownerId ||
      context.attemptId !== input.attemptId ||
      context.hubOrigin !== input.hubOrigin ||
      context.sourceClientId !== input.sourceClientId ||
      context.revision !== input.revision ||
      context.expiresAt !== input.expiresAt.toISOString()
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Prévia de gestão inconsistente.");
    }
    await this.db.query(
      `INSERT INTO gestao_fonte_preview_v2(id,persona_id,owner_id,attempt_id,hub_origin,source_client_id,revision,contexto_enc,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        input.id,
        input.personaId,
        input.ownerId,
        input.attemptId,
        input.hubOrigin,
        input.sourceClientId,
        input.revision,
        crypto.encrypt(
          JSON.stringify({
            ...context,
            ...(input.secretCipher ? { secretEnvelope: crypto.decrypt(input.secretCipher) } : {}),
          }),
        ),
        input.expiresAt,
      ],
    );
  }

  async preview(id: string, personaId: string): Promise<GestaoFontePreview | null> {
    const crypto = requireCrypto(this.crypto);
    const r = await this.db.query<PreviewRow>(
      "SELECT * FROM gestao_fonte_preview_v2 WHERE id=$1 AND persona_id=$2 FOR UPDATE",
      [id, personaId],
    );
    const row = r.rows[0];
    return row ? previewFrom(row, crypto) : null;
  }

  async consumePreview(id: string, personaId: string, now: Date): Promise<GestaoFontePreview> {
    const crypto = requireCrypto(this.crypto);
    const r = await this.db.query<PreviewRow>(
      `UPDATE gestao_fonte_preview_v2 SET consumed_at=$3
       WHERE id=$1 AND persona_id=$2 AND consumed_at IS NULL AND cancelled_at IS NULL
        AND expires_at>GREATEST($3,clock_timestamp()) RETURNING *`,
      [id, personaId, now],
    );
    const row = r.rows[0];
    if (!row) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Prévia expirou, foi cancelada ou já usada.");
    }
    return previewFrom(row, crypto);
  }

  async cancelPreview(id: string, personaId: string, now: Date): Promise<void> {
    const r = await this.db.query(
      `UPDATE gestao_fonte_preview_v2 SET cancelled_at=$3
       WHERE id=$1 AND persona_id=$2 AND consumed_at IS NULL AND cancelled_at IS NULL RETURNING id`,
      [id, personaId, now],
    );
    if (r.rowCount !== 1) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Prévia indisponível para cancelamento.");
    }
  }

  async saveSourceClient(value: GestaoFonteClient): Promise<void> {
    await this.db.query(
      `INSERT INTO gestao_fonte_client_v2(fonte_id,persona_id,hub_origin,hub_client_id,identity_revision,verified_at)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(fonte_id) DO UPDATE SET hub_origin=excluded.hub_origin,hub_client_id=excluded.hub_client_id,
        identity_revision=excluded.identity_revision,verified_at=excluded.verified_at
        WHERE gestao_fonte_client_v2.persona_id=excluded.persona_id`,
      [
        value.fonteId,
        value.personaId,
        value.hubOrigin,
        value.hubClientId,
        value.identityRevision,
        value.verifiedAt,
      ],
    );
  }

  async sourceClient(personaId: string, fonteId: string): Promise<GestaoFonteClient | null> {
    const r = await this.db.query<ClientRow>(
      "SELECT * FROM gestao_fonte_client_v2 WHERE persona_id=$1 AND fonte_id=$2",
      [personaId, fonteId],
    );
    const row = r.rows[0];
    return row ? clientFrom(row) : null;
  }

  async deleteSourceClient(personaId: string, fonteId: string): Promise<void> {
    await this.db.query("DELETE FROM gestao_fonte_client_v2 WHERE persona_id=$1 AND fonte_id=$2", [
      personaId,
      fonteId,
    ]);
  }

  async recordAttempt(value: {
    attemptId: string;
    personaId: string;
    ownerId: string;
    fonteId: string | null;
    contentHash: string;
    state: GestaoFonteAttemptState;
    resultado: Readonly<Record<string, unknown>>;
  }): Promise<GestaoFonteAttempt> {
    const existing = await this.attempt(value.personaId, value.attemptId);
    if (existing) {
      if (existing.contentHash !== value.contentHash) {
        throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa com conteúdo diferente.");
      }
      return existing;
    }
    const r = await this.db.query<AttemptRow>(
      `INSERT INTO gestao_fonte_attempt_v2(attempt_id,persona_id,owner_id,fonte_id,content_hash,state,resultado)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        value.attemptId,
        value.personaId,
        value.ownerId,
        value.fonteId,
        value.contentHash,
        value.state,
        JSON.stringify(value.resultado),
      ],
    );
    return attemptFrom(r.rows[0]!);
  }

  async attempt(personaId: string, attemptId: string): Promise<GestaoFonteAttempt | null> {
    const r = await this.db.query<AttemptRow>(
      "SELECT * FROM gestao_fonte_attempt_v2 WHERE persona_id=$1 AND attempt_id=$2 FOR UPDATE",
      [personaId, attemptId],
    );
    const row = r.rows[0];
    return row ? attemptFrom(row) : null;
  }

  async listAttempts(personaId: string, ownerId: string): Promise<readonly GestaoFonteAttempt[]> {
    const result = await this.db.query<AttemptRow>(
      "SELECT * FROM gestao_fonte_attempt_v2 WHERE persona_id=$1 AND owner_id=$2 ORDER BY created_at DESC, attempt_id LIMIT 100",
      [personaId, ownerId],
    );
    return result.rows.map(attemptFrom);
  }

  async peekPreviewSecrets(previewId: string, personaId: string): Promise<string | null> {
    const result = await this.db.query<PreviewRow>(
      "SELECT * FROM gestao_fonte_preview_v2 WHERE id=$1 AND persona_id=$2 AND consumed_at IS NULL AND cancelled_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE",
      [previewId, personaId],
    );
    if (!result.rows[0]) return null;
    const crypto = requireCrypto(this.crypto);
    const secret = readEnvelope(result.rows[0], crypto).secretEnvelope;
    return secret ? crypto.encrypt(secret) : null;
  }

  async takePreviewSecrets(previewId: string, personaId: string): Promise<string | null> {
    const cipher = await this.peekPreviewSecrets(previewId, personaId);
    if (cipher) await this.cancelPreview(previewId, personaId, new Date());
    return cipher;
  }

  async updateAttempt(
    input: Parameters<GestaoFonteStore["updateAttempt"]>[0],
  ): Promise<GestaoFonteAttempt> {
    const result = await this.db.query<AttemptRow>(
      `UPDATE gestao_fonte_attempt_v2 SET state=$4,resultado=$5,fonte_id=CASE WHEN $6::boolean THEN $7::uuid ELSE fonte_id END
       WHERE persona_id=$1 AND attempt_id=$2 AND content_hash=$3 AND state='preview' RETURNING *`,
      [
        input.personaId,
        input.attemptId,
        input.contentHash,
        input.state,
        JSON.stringify(input.resultado),
        input.fonteId !== undefined,
        input.fonteId ?? null,
      ],
    );
    if (!result.rows[0])
      throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa concluída ou divergente.");
    return attemptFrom(result.rows[0]);
  }

  async commitRegistration(
    input: Parameters<GestaoFonteStore["commitRegistration"]>[0],
  ): ReturnType<GestaoFonteStore["commitRegistration"]> {
    const { personaId, source, attempt, client } = input;
    const persona = await this.tx.findPersona(personaId);
    if (
      !persona?.active ||
      persona.ownerId !== attempt.ownerId ||
      client.personaId !== personaId ||
      source.personaId !== personaId ||
      source.id !== attempt.fonteId ||
      client.fonteId !== source.id
    ) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Responsável ou fonte divergente.");
    }
    const current = await this.attempt(personaId, attempt.attemptId);
    if (
      current?.state !== "preview" ||
      current.contentHash !== attempt.contentHash ||
      current.ownerId !== attempt.ownerId
    ) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa indisponível.");
    }
    const preview = await this.consumePreview(input.previewId, personaId, input.now);
    if (
      preview.ownerId !== attempt.ownerId ||
      preview.attemptId !== attempt.attemptId ||
      preview.hubOrigin !== client.hubOrigin ||
      preview.sourceClientId !== client.hubClientId ||
      !source.identityHash ||
      preview.context.identityHash !== source.identityHash ||
      preview.context.agentId !== source.agentId ||
      preview.context.database !== source.database ||
      preview.context.dialect !== source.dialect
    ) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Prévia não corresponde à tentativa.");
    }
    // The repository holds the persona row lock, including across processes.
    const duplicate = await this.db.query<{ id: string }>(
      `SELECT f.id FROM fonte f JOIN gestao_fonte_client_v2 c ON c.persona_id=f.persona_id AND c.fonte_id=f.id
       WHERE f.persona_id=$1 AND f.agent_id=$2 AND f.identity_hash=$3 AND c.hub_client_id=$4
       AND f.finalidade=$5 AND f.ambiente=$6 AND c.hub_origin=$7 ORDER BY f.id LIMIT 1`,
      [
        personaId,
        source.agentId,
        source.identityHash,
        client.hubClientId,
        source.purpose,
        source.environment,
        client.hubOrigin,
      ],
    );
    const existing = duplicate.rows[0];
    if (existing) {
      const known = (await this.tx.listSources(personaId)).find((item) => item.id === existing.id);
      if (!known) throw new PersonaV2Error("OPERATION_CONFLICT", "Fonte indisponível.");
      const receipt = await this.updateAttempt({
        personaId,
        attemptId: attempt.attemptId,
        contentHash: attempt.contentHash,
        state: "preview",
        fonteId: known.id,
        resultado: { status: "existing", sourceId: known.id, clientId: client.hubClientId },
      });
      return { source: known, preview, attempt: receipt };
    }
    await this.tx.setAdministrativeActor(attempt.ownerId);
    const physicalSourceId = await this.tx.physicalSource(
      requireCrypto(this.crypto).sha256Hex(
        JSON.stringify([new URL(client.hubOrigin).origin, source.identityHash]),
      ),
    );
    const saved = { ...source, physicalSourceId };
    await this.tx.addSource(saved, input.credentials);
    await this.saveSourceClient(client);
    const recorded = await this.db.query<AttemptRow>(
      `UPDATE gestao_fonte_attempt_v2 SET state='committed',fonte_id=$3,resultado=$4
       WHERE persona_id=$1 AND attempt_id=$2 AND state='preview' AND content_hash=$5 RETURNING *`,
      [
        personaId,
        attempt.attemptId,
        source.id,
        JSON.stringify(attempt.resultado),
        attempt.contentHash,
      ],
    );
    const row = recorded.rows[0];
    if (!row) throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa já concluída.");
    return { source: saved, preview, attempt: attemptFrom(row) };
  }
}
