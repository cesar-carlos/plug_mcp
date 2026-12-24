import type {
  GestaoFonteAttempt,
  GestaoFonteAttemptState,
  GestaoFonteClient,
  GestaoFontePreview,
  GestaoFontePreviewContext,
} from "../persona-v2/gestao-persistence.js";
import type { Source } from "../persona-v2/model.js";

export interface GestaoFonteSourceCredentials {
  readonly emailEnc: string;
  readonly passwordEnc: string;
  readonly clientTokenEnc: string;
}

/**
 * Porta de M01: prévia, comprovante e Client confirmado da fonte.
 * `commitRegistration` é a transação MCP do cadastro protegido: consome a
 * prévia e grava fonte, credencial cifrada, Client, auditoria e comprovante
 * juntos. Falha reverte tudo; fonte sem comprovante não fica visível.
 * P00 incorpora o BEGIN/COMMIT no adaptador PostgreSQL.
 */
export interface GestaoFonteStore {
  savePreview(input: {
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
  }): Promise<void>;
  preview(id: string, personaId: string): Promise<GestaoFontePreview | null>;
  consumePreview(id: string, personaId: string, now: Date): Promise<GestaoFontePreview>;
  cancelPreview(id: string, personaId: string, now: Date): Promise<void>;
  saveSourceClient(value: GestaoFonteClient): Promise<void>;
  sourceClient(personaId: string, fonteId: string): Promise<GestaoFonteClient | null>;
  deleteSourceClient(personaId: string, fonteId: string): Promise<void>;
  recordAttempt(value: {
    attemptId: string;
    personaId: string;
    ownerId: string;
    fonteId: string | null;
    contentHash: string;
    state: GestaoFonteAttemptState;
    resultado: Readonly<Record<string, unknown>>;
  }): Promise<GestaoFonteAttempt>;
  attempt(personaId: string, attemptId: string): Promise<GestaoFonteAttempt | null>;
  updateAttempt(input: {
    personaId: string;
    attemptId: string;
    contentHash: string;
    state: GestaoFonteAttemptState;
    fonteId?: string | null;
    resultado: Readonly<Record<string, unknown>>;
  }): Promise<GestaoFonteAttempt>;
  commitRegistration(input: {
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
  }>;
}

/**
 * Extensão M04 sobre a porta de M01: listagem, transição de estado e cifra
 * temporária da credencial. P00/M01 incorporam no adaptador PostgreSQL.
 */
export interface GestaoFonteCadastroStore extends GestaoFonteStore {
  /** Atomically attach the verified preview and its receipt when the store spans transactions. */
  saveVerifiedPreview?(
    preview: Parameters<GestaoFonteStore["savePreview"]>[0],
    update: Parameters<GestaoFonteStore["updateAttempt"]>[0],
  ): Promise<GestaoFonteAttempt>;
  listAttempts(personaId: string, ownerId: string): Promise<readonly GestaoFonteAttempt[]>;
  peekPreviewSecrets(previewId: string, personaId: string): Promise<string | null>;
  takePreviewSecrets(previewId: string, personaId: string): Promise<string | null>;
}
