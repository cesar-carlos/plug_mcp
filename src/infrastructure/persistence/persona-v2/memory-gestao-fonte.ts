/* eslint-disable @typescript-eslint/require-await -- fake in-memory of the M01/M04 port */
import type {
  GestaoFonteCadastroStore,
  GestaoFonteSourceCredentials,
} from "../../../domain/ports/gestao-fonte.port.js";
import { PersonaV2Error, type Source } from "../../../domain/persona-v2/model.js";
import {
  gestaoFontePreviewContextSchema,
  type GestaoFonteAttempt,
  type GestaoFonteAttemptState,
  type GestaoFonteClient,
  type GestaoFontePreview,
  type GestaoFontePreviewContext,
} from "../../../domain/persona-v2/gestao-persistence.js";

interface StoredPreview {
  id: string;
  personaId: string;
  ownerId: string;
  attemptId: string;
  hubOrigin: string;
  sourceClientId: string;
  revision: number;
  context: GestaoFontePreviewContext;
  expiresAt: Date;
  consumedAt: Date | null;
  cancelledAt: Date | null;
  secrets?: string;
}

interface StoredAttempt {
  attemptId: string;
  personaId: string;
  ownerId: string;
  fonteId: string | null;
  contentHash: string;
  state: GestaoFonteAttemptState;
  resultado: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface GestaoFonteAuditRecord {
  readonly fonteId: string;
  readonly evento: "source.created";
}

export class MemoryGestaoFonteStore implements GestaoFonteCadastroStore {
  /** Test hook: throw after persisting the source and before the receipt. */
  failOnceAfterPersistingSource = false;
  readonly audit: GestaoFonteAuditRecord[] = [];
  private readonly previews = new Map<string, StoredPreview>();
  private readonly attempts = new Map<string, StoredAttempt>();
  private readonly clients = new Map<string, GestaoFonteClient>();
  private readonly sources = new Map<string, Source>();
  private readonly credentials = new Map<string, GestaoFonteSourceCredentials>();

  constructor(private readonly persistedSources: Source[] = []) {}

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
    this.previews.set(input.id, {
      id: input.id,
      personaId: input.personaId,
      ownerId: input.ownerId,
      attemptId: input.attemptId,
      hubOrigin: input.hubOrigin,
      sourceClientId: input.sourceClientId,
      revision: input.revision,
      context,
      secrets: input.secretCipher,
      expiresAt: input.expiresAt,
      consumedAt: null,
      cancelledAt: null,
    });
  }

  async preview(id: string, personaId: string): Promise<GestaoFontePreview | null> {
    const row = this.previews.get(id);
    if (row?.personaId !== personaId) return null;
    return this.clonePreview(row);
  }

  async consumePreview(id: string, personaId: string, now: Date): Promise<GestaoFontePreview> {
    const row = this.previews.get(id);
    if (row?.personaId !== personaId || row.consumedAt || row.cancelledAt || row.expiresAt <= now) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Prévia expirou, foi cancelada ou já usada.");
    }
    row.consumedAt = now;
    return this.clonePreview(row);
  }

  async cancelPreview(id: string, personaId: string, now: Date): Promise<void> {
    const row = this.previews.get(id);
    if (row?.personaId !== personaId || row.consumedAt || row.cancelledAt) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Prévia indisponível para cancelamento.");
    }
    row.cancelledAt = now;
  }

  async saveSourceClient(value: GestaoFonteClient): Promise<void> {
    this.clients.set(`${value.personaId}:${value.fonteId}`, { ...value });
  }

  async sourceClient(personaId: string, fonteId: string): Promise<GestaoFonteClient | null> {
    return this.clients.get(`${personaId}:${fonteId}`) ?? null;
  }

  async deleteSourceClient(personaId: string, fonteId: string): Promise<void> {
    this.clients.delete(`${personaId}:${fonteId}`);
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
    const now = new Date();
    const recorded: StoredAttempt = {
      attemptId: value.attemptId,
      personaId: value.personaId,
      ownerId: value.ownerId,
      fonteId: value.fonteId,
      contentHash: value.contentHash,
      state: value.state,
      resultado: { ...value.resultado },
      createdAt: now,
      updatedAt: now,
    };
    this.attempts.set(this.key(value.personaId, value.attemptId), recorded);
    return { ...recorded, resultado: { ...recorded.resultado } };
  }

  async attempt(personaId: string, attemptId: string): Promise<GestaoFonteAttempt | null> {
    const row = this.attempts.get(this.key(personaId, attemptId));
    return row ? { ...row, resultado: { ...row.resultado } } : null;
  }

  async commitRegistration(input: {
    previewId: string;
    personaId: string;
    now: Date;
    source: Source;
    credentials: GestaoFonteSourceCredentials;
    client: GestaoFonteClient;
    attempt: {
      attemptId: string;
      ownerId: string;
      fonteId: string;
      contentHash: string;
      resultado: Readonly<Record<string, unknown>>;
    };
  }): Promise<{
    preview: GestaoFontePreview;
    attempt: GestaoFonteAttempt;
    source: Source;
  }> {
    if (
      input.client.personaId !== input.personaId ||
      input.client.fonteId !== input.attempt.fonteId ||
      input.source.id !== input.attempt.fonteId ||
      input.source.personaId !== input.personaId
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Client da fonte não corresponde à tentativa.");
    }
    const previewRow = this.previews.get(input.previewId);
    const attemptKey = this.key(input.personaId, input.attempt.attemptId);
    const attemptRow = this.attempts.get(attemptKey);
    const clientKey = `${input.personaId}:${input.client.fonteId}`;
    const previewSnapshot = previewRow ? this.snapshotPreview(previewRow) : undefined;
    const attemptSnapshot = attemptRow ? this.snapshotAttempt(attemptRow) : undefined;
    const hadSource = this.sources.has(input.source.id);
    const hadClient = this.clients.has(clientKey);
    const hadCredentials = this.credentials.has(input.source.credentialId);
    const auditLength = this.audit.length;
    const persistedLength = this.persistedSources.length;
    const rollback = (): void => {
      if (previewSnapshot) this.previews.set(input.previewId, previewSnapshot);
      else this.previews.delete(input.previewId);
      if (attemptSnapshot) this.attempts.set(attemptKey, attemptSnapshot);
      else this.attempts.delete(attemptKey);
      if (!hadSource) this.sources.delete(input.source.id);
      if (!hadCredentials) this.credentials.delete(input.source.credentialId);
      if (!hadClient) this.clients.delete(clientKey);
      this.audit.length = auditLength;
      this.persistedSources.length = persistedLength;
    };
    try {
      const preview = await this.consumePreview(input.previewId, input.personaId, input.now);
      if (
        preview.attemptId !== input.attempt.attemptId ||
        preview.ownerId !== input.attempt.ownerId
      ) {
        throw new PersonaV2Error("OPERATION_CONFLICT", "Prévia não corresponde à tentativa.");
      }
      const secrets = await this.takePreviewSecrets(input.previewId);
      if (!secrets) {
        throw new PersonaV2Error("OPERATION_CONFLICT", "Prévia sem credencial temporária.");
      }
      const source: Source = { ...input.source };
      this.sources.set(source.id, source);
      this.credentials.set(source.credentialId, { ...input.credentials });
      if (this.failOnceAfterPersistingSource) {
        this.failOnceAfterPersistingSource = false;
        throw new Error("simulated commit failure after source");
      }
      await this.saveSourceClient(input.client);
      this.audit.push({ fonteId: source.id, evento: "source.created" });
      const committed = await this.updateAttempt({
        personaId: input.personaId,
        attemptId: input.attempt.attemptId,
        contentHash: input.attempt.contentHash,
        state: "committed",
        fonteId: input.attempt.fonteId,
        resultado: input.attempt.resultado,
      });
      this.persistedSources.push(source);
      return { preview, attempt: committed, source };
    } catch (error) {
      rollback();
      throw error;
    }
  }

  async listAttempts(personaId: string, ownerId: string): Promise<readonly GestaoFonteAttempt[]> {
    return [...this.attempts.values()]
      .filter((item) => item.personaId === personaId && item.ownerId === ownerId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .map((item) => ({ ...item, resultado: { ...item.resultado } }));
  }

  async updateAttempt(input: {
    personaId: string;
    attemptId: string;
    contentHash: string;
    state: GestaoFonteAttemptState;
    fonteId?: string | null;
    resultado: Readonly<Record<string, unknown>>;
  }): Promise<GestaoFonteAttempt> {
    const row = this.attempts.get(this.key(input.personaId, input.attemptId));
    if (!row) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa indisponível.");
    }
    if (row.contentHash !== input.contentHash) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa com conteúdo diferente.");
    }
    row.state = input.state;
    row.fonteId = input.fonteId === undefined ? row.fonteId : input.fonteId;
    row.resultado = { ...input.resultado };
    row.updatedAt = new Date();
    return { ...row, resultado: { ...row.resultado } };
  }

  async peekPreviewSecrets(previewId: string): Promise<string | null> {
    return this.previews.get(previewId)?.secrets ?? null;
  }

  async takePreviewSecrets(previewId: string): Promise<string | null> {
    const row = this.previews.get(previewId);
    if (!row?.secrets) return null;
    const cipher = row.secrets;
    row.secrets = undefined;
    return cipher;
  }

  private snapshotPreview(row: StoredPreview): StoredPreview {
    return {
      ...row,
      context: { ...row.context },
      secrets: row.secrets,
    };
  }

  private snapshotAttempt(row: StoredAttempt): StoredAttempt {
    return { ...row, resultado: { ...row.resultado } };
  }

  private clonePreview(row: StoredPreview): GestaoFontePreview {
    return {
      id: row.id,
      personaId: row.personaId,
      ownerId: row.ownerId,
      attemptId: row.attemptId,
      hubOrigin: row.hubOrigin,
      sourceClientId: row.sourceClientId,
      revision: row.revision,
      context: { ...row.context },
      expiresAt: row.expiresAt,
      consumedAt: row.consumedAt,
      cancelledAt: row.cancelledAt,
    };
  }

  private key(personaId: string, attemptId: string): string {
    return `${personaId}:${attemptId}`;
  }
}
