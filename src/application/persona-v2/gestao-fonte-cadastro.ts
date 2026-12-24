import type { CryptoPort } from "../../domain/ports/crypto.port.js";
import type { GestaoAccountRefResolvePort } from "../../domain/ports/gestao-fonte-account.port.js";
import type { GestaoFonteCadastroStore } from "../../domain/ports/gestao-fonte.port.js";
import type {
  AdministrativeSession,
  SourceVerificationPort,
} from "../../domain/ports/persona-v2.port.js";
import { PersonaV2Error, type Persona, type Source } from "../../domain/persona-v2/model.js";
import {
  GESTAO_PREVIEW_TTL_MS,
  type GestaoFonteAttempt,
} from "../../domain/persona-v2/gestao-persistence.js";
import { sourceRestrictionsSchema } from "../../domain/persona-v2/source-restrictions.js";
import type { SourceConfirmationInput, SourceVerifyInput } from "./source-registration.js";
import type { GestaoFonteAttemptStatus } from "./gestao-fonte-rotas.js";

const SESSION_TTL_MS = 15 * 60 * 1000;

export interface GestaoFontePreviewSummary {
  readonly accountLabel: string;
  readonly agentName: string;
  readonly database: string;
  readonly dialect: Source["dialect"];
  readonly environment: string;
  readonly purpose: string;
  readonly physicalIdentity: string;
  readonly clientId: string;
}

export interface GestaoFonteSimilarSource extends GestaoFontePreviewSummary {
  readonly id: string;
  readonly name: string;
  readonly agentId: string;
}

export interface GestaoFontePreviewView {
  readonly attemptId: string;
  readonly previewRef: string;
  readonly revision: string;
  readonly expiresAt: string;
  readonly summary: GestaoFontePreviewSummary;
  readonly similar: readonly GestaoFonteSimilarSource[];
}

export interface GestaoFonteAttemptView {
  readonly attemptId: string;
  readonly status: GestaoFonteAttemptStatus;
  readonly preview?: GestaoFontePreviewView;
  readonly sourceId?: string;
  readonly fonte?: Source;
  readonly expectedAccountLabel?: string;
  readonly authenticatedAccountLabel?: string;
}

export interface GestaoFonteCadastroDeps {
  readonly now: () => Date;
  readonly crypto: CryptoPort;
  readonly hubOrigin: string;
  readonly sourceVerifier: SourceVerificationPort;
  readonly store: GestaoFonteCadastroStore;
  readonly validateSession: (sessionId: string) => Promise<AdministrativeSession>;
  readonly loadPersona: (personaId: string) => Promise<Persona | null>;
  readonly listSources: (personaId: string) => Promise<readonly Source[]>;
  readonly sourceClientId: (personaId: string, fonteId: string) => Promise<string | null>;
  readonly accountRefResolve?: GestaoAccountRefResolvePort;
}

interface SecretEnvelope {
  readonly accountRef: string;
  readonly email: string;
  readonly password: string;
  readonly clientToken: string;
  readonly name: string;
  readonly purpose: string;
  readonly environment: string;
  readonly dialect: Source["dialect"];
  readonly database?: string;
  readonly rowRestrictions: SourceVerifyInput["rowRestrictions"];
  readonly accountLabel: string;
  readonly agentName: string;
  readonly sessionKind: "responsible" | "source_holder";
}

export class GestaoFonteCadastro {
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: GestaoFonteCadastroDeps) {}

  async verify(
    sessionId: string,
    personaId: string,
    input: SourceVerifyInput,
  ): Promise<GestaoFonteAttemptView> {
    const session = await this.deps.validateSession(sessionId);
    const persona = await this.requirePersona(personaId, session);
    await this.assertAccountRef(sessionId, input);
    const contentHash = this.contentHash(personaId, input);
    const existing = await this.deps.store.attempt(personaId, input.attemptId);
    if (existing) {
      if (existing.ownerId !== session.owner.id || existing.contentHash !== contentHash) {
        throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa com conteúdo diferente.");
      }
      return this.viewFromAttempt(existing, input);
    }
    const claim = this.deps.crypto.randomId();
    const recorded = await this.deps.store.recordAttempt({
      attemptId: input.attemptId,
      personaId,
      ownerId: session.owner.id,
      fonteId: null,
      contentHash,
      state: "preview",
      resultado: { ...this.safeResultado(input, "preview"), claim },
    });
    if (recorded.ownerId !== session.owner.id)
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Tentativa indisponível.");
    if (recorded.resultado.claim !== claim) return this.viewFromAttempt(recorded, input);
    let verified;
    try {
      verified = await this.deps.sourceVerifier.verify({
        dialect: input.dialect,
        agentId: input.agentId,
        database: input.database,
        email: input.email,
        password: input.password,
        clientToken: input.clientToken,
        expectedClientId: input.expectedClientId,
      });
    } catch (error) {
      return this.failVerify(personaId, input, contentHash, session, error);
    }
    if (verified.clientId !== input.expectedClientId || verified.active !== true) {
      throw new PersonaV2Error(
        "CAPABILITY_UNAVAILABLE",
        "Prova da fonte não incluiu o Client autenticado.",
      );
    }
    const hubOrigin = new URL(this.deps.hubOrigin).origin;
    const sources = await this.deps.listSources(personaId);
    const similar = await this.similarSources(
      sources,
      personaId,
      verified.identityHash,
      verified.clientId,
      input.agentId,
      input.accountLabel ?? input.expectedClientId,
    );
    const duplicate = similar.find(
      (item) => item.purpose === input.purpose && item.environment === input.environment,
    );
    if (duplicate) {
      const attempt = await this.deps.store.updateAttempt({
        personaId,
        attemptId: input.attemptId,
        contentHash,
        state: "preview",
        fonteId: duplicate.id,
        resultado: {
          ...this.safeResultado(input, "existing"),
          sourceId: duplicate.id,
          clientId: verified.clientId,
        },
      });
      return this.viewFromAttempt(
        attempt,
        input,
        sources.find((s) => s.id === duplicate.id),
      );
    }
    const now = this.deps.now();
    const expiresAt = new Date(
      Math.min(
        now.getTime() + GESTAO_PREVIEW_TTL_MS,
        session.expiresAt.getTime(),
        now.getTime() + SESSION_TTL_MS,
      ),
    );
    const previewId = this.deps.crypto.randomId();
    const revision = 1;
    const contextPurpose =
      input.purpose.length <= 200 ? input.purpose : input.purpose.slice(0, 200);
    try {
      const secrets: SecretEnvelope = {
        accountRef: input.accountRef,
        email: input.email,
        password: input.password,
        clientToken: input.clientToken,
        name: input.name,
        purpose: input.purpose,
        environment: input.environment,
        dialect: input.dialect,
        database: input.database,
        rowRestrictions: input.rowRestrictions,
        accountLabel: input.accountLabel ?? input.expectedClientId,
        agentName: input.agentName ?? input.agentId,
        sessionKind: input.sessionKind,
      };
      const preview = {
        id: previewId,
        secretCipher: this.deps.crypto.encrypt(JSON.stringify(secrets)),
        personaId,
        ownerId: persona.ownerId,
        attemptId: input.attemptId,
        hubOrigin,
        sourceClientId: verified.clientId,
        revision,
        context: {
          personaId,
          ownerId: persona.ownerId,
          attemptId: input.attemptId,
          revision,
          hubOrigin,
          sourceClientId: verified.clientId,
          agentId: input.agentId,
          identityHash: verified.identityHash,
          database: verified.database,
          dialect: verified.dialect,
          purpose: contextPurpose,
          environment: input.environment,
          expiresAt: expiresAt.toISOString(),
        },
        expiresAt,
      };
      const update: Parameters<GestaoFonteCadastroStore["updateAttempt"]>[0] = {
        personaId,
        attemptId: input.attemptId,
        contentHash,
        state: "preview",
        resultado: {
          ...this.safeResultado(input, "preview"),
          previewRef: previewId,
          revision: String(revision),
          expiresAt: expiresAt.toISOString(),
          clientId: verified.clientId,
          physicalIdentity: verified.identityHash,
          database: verified.database,
          dialect: verified.dialect,
          similar,
        },
      };
      if (this.deps.store.saveVerifiedPreview) {
        return this.viewFromAttempt(
          await this.deps.store.saveVerifiedPreview(preview, update),
          input,
        );
      }
      await this.deps.store.savePreview(preview);
      return this.viewFromAttempt(await this.deps.store.updateAttempt(update), input);
    } catch (error) {
      await this.markUncertain(personaId, input.attemptId, contentHash, input, error);
      return {
        attemptId: input.attemptId,
        status: "uncertain",
        expectedAccountLabel: input.accountLabel,
      };
    }
  }

  async confirm(
    sessionId: string,
    personaId: string,
    input: SourceConfirmationInput,
  ): Promise<GestaoFonteAttemptView> {
    const session = await this.deps.validateSession(sessionId);
    await this.requirePersona(personaId, session);
    const revision = Number(input.expectedRevision);
    if (!Number.isInteger(revision) || revision < 1) {
      throw new PersonaV2Error("INVALID_PLAN", "Revisão da prévia inválida.");
    }
    const stored = await this.deps.store.attempt(personaId, input.attemptId);
    if (stored?.ownerId !== session.owner.id) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Tentativa de cadastro indisponível.");
    }
    if (stored.state === "uncertain") {
      return { attemptId: stored.attemptId, status: "uncertain" };
    }
    if (
      (stored.state === "committed" || stored.resultado.status === "existing") &&
      stored.fonteId
    ) {
      const sources = await this.deps.listSources(personaId);
      return this.viewFromAttempt(
        stored,
        undefined,
        sources.find((item) => item.id === stored.fonteId),
      );
    }
    const preview = await this.deps.store.preview(input.previewRef, personaId);
    if (
      preview?.attemptId !== input.attemptId ||
      preview.revision !== revision ||
      preview.consumedAt ||
      preview.cancelledAt ||
      preview.expiresAt <= this.deps.now()
    ) {
      throw new PersonaV2Error("OPERATION_EXPIRED", "Prévia expirou, foi cancelada ou já usada.");
    }
    const cipher = await this.deps.store.peekPreviewSecrets(input.previewRef, personaId);
    if (!cipher) {
      await this.markUncertain(personaId, input.attemptId, stored.contentHash, undefined);
      return { attemptId: input.attemptId, status: "uncertain" };
    }
    const secrets = this.parseSecrets(this.deps.crypto.decrypt(cipher));
    await this.assertAccountRef(sessionId, {
      accountRef: secrets.accountRef,
      expectedClientId: preview.sourceClientId,
    });
    if (secrets.sessionKind !== "responsible") {
      throw new PersonaV2Error(
        "AUTHORIZATION_DENIED",
        "Somente o responsável da persona confirma o cadastro.",
      );
    }
    let verified;
    try {
      verified = await this.deps.sourceVerifier.verify({
        dialect: secrets.dialect,
        agentId: preview.context.agentId ?? "",
        database: secrets.database,
        email: secrets.email,
        password: secrets.password,
        clientToken: secrets.clientToken,
        expectedClientId: preview.sourceClientId,
      });
    } catch (error) {
      return this.failVerify(
        personaId,
        {
          attemptId: input.attemptId,
          accountRef: "",
          expectedClientId: preview.sourceClientId,
          agentId: preview.context.agentId ?? "",
          name: secrets.name,
          purpose: secrets.purpose,
          environment: secrets.environment,
          dialect: secrets.dialect,
          email: secrets.email,
          password: secrets.password,
          clientToken: secrets.clientToken,
          sessionKind: secrets.sessionKind,
          accountLabel: secrets.accountLabel,
          agentName: secrets.agentName,
          rowRestrictions: secrets.rowRestrictions,
        },
        stored.contentHash,
        session,
        error,
      );
    }
    const confirmedClientId = verified.clientId;
    if (
      verified.active !== true ||
      !confirmedClientId ||
      confirmedClientId !== preview.sourceClientId ||
      verified.identityHash !== preview.context.identityHash
    ) {
      throw new PersonaV2Error(
        "STALE_AUTHORIZATION",
        "Identidade da fonte divergiu da prévia. Hash físico igual não troca a conta.",
        { authorizationReason: "identity_invalid" },
      );
    }
    const currentSession = await this.deps.validateSession(sessionId);
    if (currentSession.owner.id !== session.owner.id)
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão do responsável alterada.");
    await this.assertAccountRef(sessionId, {
      accountRef: secrets.accountRef,
      expectedClientId: preview.sourceClientId,
    });
    return this.serialize(personaId, async () => {
      try {
        const latest = await this.deps.store.attempt(personaId, input.attemptId);
        if (latest?.state === "uncertain") {
          return { attemptId: latest.attemptId, status: "uncertain" };
        }
        if (
          latest?.fonteId &&
          (latest.state === "committed" || latest.resultado.status === "existing")
        ) {
          const sources = await this.deps.listSources(personaId);
          return this.viewFromAttempt(
            latest,
            undefined,
            sources.find((item) => item.id === latest.fonteId),
          );
        }
        const livePreview = await this.deps.store.preview(input.previewRef, personaId);
        if (
          livePreview?.attemptId !== input.attemptId ||
          livePreview.revision !== revision ||
          livePreview.consumedAt ||
          livePreview.cancelledAt ||
          livePreview.expiresAt <= this.deps.now()
        ) {
          throw new PersonaV2Error(
            "OPERATION_EXPIRED",
            "Prévia expirou, foi cancelada ou já usada.",
          );
        }
        const sources = await this.deps.listSources(personaId);
        const similar = await this.similarSources(
          sources,
          personaId,
          verified.identityHash,
          confirmedClientId,
          livePreview.context.agentId ?? "",
          secrets.accountLabel,
        );
        const duplicate = similar.find(
          (item) => item.purpose === secrets.purpose && item.environment === secrets.environment,
        );
        if (duplicate) {
          await this.deps.store.takePreviewSecrets(input.previewRef, personaId);
          const attempt = await this.deps.store.updateAttempt({
            personaId,
            attemptId: input.attemptId,
            contentHash: stored.contentHash,
            state: "preview",
            fonteId: duplicate.id,
            resultado: {
              status: "existing",
              sourceId: duplicate.id,
              clientId: confirmedClientId,
            },
          });
          return this.viewFromAttempt(
            attempt,
            undefined,
            sources.find((item) => item.id === duplicate.id),
          );
        }
        const fonteId = this.deps.crypto.randomId();
        const credentialId = this.deps.crypto.randomId();
        const source: Source = {
          id: fonteId,
          personaId,
          physicalSourceId: this.deps.crypto.sha256Hex(verified.identityHash),
          name: secrets.name,
          purpose: secrets.purpose,
          environment: secrets.environment,
          agentId: livePreview.context.agentId ?? "",
          database: verified.database,
          dialect: verified.dialect,
          identityHash: verified.identityHash,
          identityVerifiedAt: verified.verifiedAt,
          credentialId,
          credentialVersion: 1,
          rowRestrictions: secrets.rowRestrictions,
          authorizationVersion: 1,
          active: true,
          replacedBySourceId: null,
        };
        const committed = await this.deps.store.commitRegistration({
          previewId: input.previewRef,
          personaId,
          now: this.deps.now(),
          source,
          credentials: {
            emailEnc: this.deps.crypto.encrypt(secrets.email),
            passwordEnc: this.deps.crypto.encrypt(secrets.password),
            clientTokenEnc: this.deps.crypto.encrypt(secrets.clientToken),
          },
          client: {
            fonteId: source.id,
            personaId,
            hubOrigin: livePreview.hubOrigin,
            hubClientId: confirmedClientId,
            identityRevision: 1,
            verifiedAt: new Date(verified.verifiedAt),
          },
          attempt: {
            attemptId: input.attemptId,
            ownerId: session.owner.id,
            fonteId: source.id,
            contentHash: stored.contentHash,
            resultado: {
              status: "saved",
              sourceId: source.id,
              clientId: confirmedClientId,
              grants: false,
              published: false,
            },
          },
        });
        return this.viewFromAttempt(committed.attempt, undefined, committed.source);
      } catch (error) {
        await this.markUncertain(personaId, input.attemptId, stored.contentHash, undefined, error);
        return { attemptId: input.attemptId, status: "uncertain" };
      }
    });
  }

  async readAttempt(
    sessionId: string,
    personaId: string,
    attemptId: string,
  ): Promise<GestaoFonteAttemptView> {
    const session = await this.deps.validateSession(sessionId);
    await this.requirePersona(personaId, session);
    const stored = await this.deps.store.attempt(personaId, attemptId);
    if (stored?.ownerId !== session.owner.id) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Tentativa indisponível nesta persona.");
    }
    const sources = await this.deps.listSources(personaId);
    return this.viewFromAttempt(
      stored,
      undefined,
      stored.fonteId ? sources.find((item) => item.id === stored.fonteId) : undefined,
    );
  }

  async listAttempts(
    sessionId: string,
    personaId: string,
  ): Promise<readonly GestaoFonteAttemptView[]> {
    const session = await this.deps.validateSession(sessionId);
    await this.requirePersona(personaId, session);
    const sources = await this.deps.listSources(personaId);
    const items = await this.deps.store.listAttempts(personaId, session.owner.id);
    return items.map((item) =>
      this.viewFromAttempt(
        item,
        undefined,
        item.fonteId ? sources.find((source) => source.id === item.fonteId) : undefined,
      ),
    );
  }

  private async assertAccountRef(
    sessionId: string,
    input: Pick<SourceVerifyInput, "accountRef" | "expectedClientId">,
  ): Promise<void> {
    const resolve = this.deps.accountRefResolve;
    if (!resolve) return;
    const resolved = await resolve.resolve(sessionId, input.accountRef);
    if (
      !resolved?.active ||
      resolved.accountRef !== input.accountRef ||
      resolved.clientId !== input.expectedClientId
    ) {
      throw new PersonaV2Error(
        "AUTHORIZATION_DENIED",
        "A conta autenticada não é a solicitante selecionada.",
        {
          authorizationReason: "identity_invalid",
          hint: "SOURCE_ACCOUNT_MISMATCH",
        },
      );
    }
  }

  private async requirePersona(
    personaId: string,
    session: AdministrativeSession,
  ): Promise<Persona> {
    const persona = await this.deps.loadPersona(personaId);
    if (!persona?.active || persona.ownerId !== session.owner.id) {
      throw new PersonaV2Error(
        "AUTHORIZATION_DENIED",
        "Persona indisponível para este responsável.",
      );
    }
    return persona;
  }

  private async failVerify(
    personaId: string,
    input: SourceVerifyInput,
    contentHash: string,
    session: AdministrativeSession,
    error: unknown,
  ): Promise<GestaoFonteAttemptView> {
    const mapped = this.mapFailure(error);
    if (mapped) {
      const attempt = await this.deps.store.updateAttempt({
        personaId,
        attemptId: input.attemptId,
        contentHash,
        state: mapped === "pending" ? "preview" : "preview",
        resultado: {
          ...this.safeResultado(input, mapped),
          authenticatedAccountLabel: mapped === "wrong_account" ? "outra conta" : undefined,
        },
      });
      return {
        ...this.viewFromAttempt(attempt, input),
        expectedAccountLabel: input.accountLabel,
        authenticatedAccountLabel: mapped === "wrong_account" ? "outra conta" : input.accountLabel,
      };
    }
    await this.markUncertain(personaId, input.attemptId, contentHash, input, error);
    if (error instanceof PersonaV2Error) throw error;
    return { attemptId: input.attemptId, status: "uncertain" };
  }

  private mapFailure(error: unknown): GestaoFonteAttemptStatus | undefined {
    if (!(error instanceof PersonaV2Error)) return undefined;
    if (
      error.hint === "SOURCE_ACCOUNT_MISMATCH" ||
      error.authorizationReason === "identity_invalid"
    ) {
      return "wrong_account";
    }
    if (error.hint === "ACCESS_REVOKED") return "revoked";
    if (error.hint === "ACCESS_PENDING") return "pending";
    return undefined;
  }

  private async markUncertain(
    personaId: string,
    attemptId: string,
    contentHash: string,
    input?: SourceVerifyInput,
    error?: unknown,
  ): Promise<void> {
    try {
      await this.deps.store.updateAttempt({
        personaId,
        attemptId,
        contentHash,
        state: "uncertain",
        resultado: {
          ...(input ? this.safeResultado(input, "uncertain") : { status: "uncertain" }),
          interrupted: true,
        },
      });
    } catch {
      void error;
    }
  }

  private async similarSources(
    sources: readonly Source[],
    personaId: string,
    identityHash: string,
    clientId: string,
    agentId: string,
    accountLabel: string,
  ): Promise<GestaoFonteSimilarSource[]> {
    const items: GestaoFonteSimilarSource[] = [];
    for (const source of sources) {
      if (source.identityHash !== identityHash || source.agentId !== agentId) continue;
      const storedClient = await this.deps.sourceClientId(personaId, source.id);
      if (storedClient !== clientId) continue;
      items.push({
        id: source.id,
        name: source.name,
        purpose: source.purpose,
        database: source.database,
        dialect: source.dialect,
        environment: source.environment,
        agentId: source.agentId,
        agentName: source.agentId,
        accountLabel,
        physicalIdentity: source.identityHash ?? identityHash,
        clientId,
      });
    }
    return items;
  }

  private contentHash(personaId: string, input: SourceVerifyInput): string {
    return this.deps.crypto.sha256Hex(
      JSON.stringify([
        input.attemptId,
        personaId,
        input.accountRef,
        input.sessionKind,
        input.requestId,
        input.expectedRevision,
        input.agentId,
        input.expectedClientId,
        input.name,
        input.purpose,
        input.environment,
        input.dialect,
        input.database ?? "",
        input.rowRestrictions,
        input.email,
        input.password,
        input.clientToken,
      ]),
    );
  }

  private safeResultado(
    input: SourceVerifyInput,
    status: GestaoFonteAttemptStatus,
  ): Record<string, unknown> {
    return {
      status,
      name: input.name,
      purpose: input.purpose,
      environment: input.environment,
      dialect: input.dialect,
      agentId: input.agentId,
      expectedClientId: input.expectedClientId,
      accountLabel: input.accountLabel ?? input.expectedClientId,
      agentName: input.agentName ?? input.agentId,
    };
  }

  private parseSecrets(raw: string): SecretEnvelope {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      throw new PersonaV2Error("INVALID_PLAN", "Prévia sem credencial temporária.");
    }
    const record = parsed as Record<string, unknown>;
    const dialect = record.dialect;
    if (
      typeof record.accountRef !== "string" ||
      typeof record.email !== "string" ||
      typeof record.password !== "string" ||
      typeof record.clientToken !== "string" ||
      typeof record.name !== "string" ||
      typeof record.purpose !== "string" ||
      typeof record.environment !== "string" ||
      (dialect !== "postgres" && dialect !== "mssql" && dialect !== "sybase") ||
      typeof record.accountLabel !== "string" ||
      typeof record.agentName !== "string" ||
      (record.sessionKind !== "responsible" && record.sessionKind !== "source_holder") ||
      !Array.isArray(record.rowRestrictions)
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Prévia sem credencial temporária.");
    }
    return {
      accountRef: record.accountRef,
      email: record.email,
      password: record.password,
      clientToken: record.clientToken,
      name: record.name,
      purpose: record.purpose,
      environment: record.environment,
      dialect,
      database: typeof record.database === "string" ? record.database : undefined,
      rowRestrictions: sourceRestrictionsSchema.parse(record.rowRestrictions),
      accountLabel: record.accountLabel,
      agentName: record.agentName,
      sessionKind: record.sessionKind,
    };
  }

  private viewFromAttempt(
    attempt: GestaoFonteAttempt,
    input?: SourceVerifyInput,
    fonte?: Source,
  ): GestaoFonteAttemptView {
    const resultado = attempt.resultado;
    const status = this.statusOf(attempt);
    const previewRef = typeof resultado.previewRef === "string" ? resultado.previewRef : undefined;
    const revision = typeof resultado.revision === "string" ? resultado.revision : undefined;
    const expiresAt = typeof resultado.expiresAt === "string" ? resultado.expiresAt : undefined;
    const accountLabel =
      (typeof resultado.accountLabel === "string" ? resultado.accountLabel : undefined) ??
      input?.accountLabel ??
      (typeof resultado.expectedClientId === "string" ? resultado.expectedClientId : undefined);
    const agentName =
      (typeof resultado.agentName === "string" ? resultado.agentName : undefined) ??
      input?.agentName;
    const database = typeof resultado.database === "string" ? resultado.database : fonte?.database;
    const dialect =
      resultado.dialect === "postgres" ||
      resultado.dialect === "mssql" ||
      resultado.dialect === "sybase"
        ? resultado.dialect
        : fonte?.dialect;
    const purpose = typeof resultado.purpose === "string" ? resultado.purpose : input?.purpose;
    const physicalIdentity =
      typeof resultado.physicalIdentity === "string"
        ? resultado.physicalIdentity
        : fonte?.identityHash;
    const clientId =
      typeof resultado.clientId === "string"
        ? resultado.clientId
        : typeof resultado.expectedClientId === "string"
          ? resultado.expectedClientId
          : input?.expectedClientId;
    const preview =
      status === "preview" &&
      previewRef &&
      revision &&
      expiresAt &&
      accountLabel &&
      agentName &&
      database &&
      dialect &&
      purpose &&
      physicalIdentity &&
      clientId
        ? {
            attemptId: attempt.attemptId,
            previewRef,
            revision,
            expiresAt,
            summary: {
              accountLabel,
              agentName,
              database,
              dialect,
              environment:
                (typeof resultado.environment === "string"
                  ? resultado.environment
                  : input?.environment) ?? "",
              purpose,
              physicalIdentity,
              clientId,
            },
            similar: this.parseSimilar(resultado.similar),
          }
        : undefined;
    const sourceId =
      typeof resultado.sourceId === "string" ? resultado.sourceId : (attempt.fonteId ?? undefined);
    return {
      attemptId: attempt.attemptId,
      status,
      preview,
      sourceId,
      fonte,
      expectedAccountLabel: accountLabel,
    };
  }

  private parseSimilar(value: unknown): GestaoFonteSimilarSource[] {
    if (!Array.isArray(value)) return [];
    const items: GestaoFonteSimilarSource[] = [];
    for (const entry of value) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      const dialect = record.dialect;
      if (
        typeof record.id !== "string" ||
        typeof record.name !== "string" ||
        typeof record.purpose !== "string" ||
        typeof record.database !== "string" ||
        (dialect !== "postgres" && dialect !== "mssql" && dialect !== "sybase") ||
        typeof record.environment !== "string" ||
        typeof record.agentId !== "string" ||
        typeof record.accountLabel !== "string" ||
        typeof record.physicalIdentity !== "string" ||
        typeof record.clientId !== "string"
      ) {
        continue;
      }
      items.push({
        id: record.id,
        name: record.name,
        purpose: record.purpose,
        database: record.database,
        dialect,
        environment: record.environment,
        agentId: record.agentId,
        agentName: typeof record.agentName === "string" ? record.agentName : record.agentId,
        accountLabel: record.accountLabel,
        physicalIdentity: record.physicalIdentity,
        clientId: record.clientId,
      });
    }
    return items;
  }

  private statusOf(attempt: GestaoFonteAttempt): GestaoFonteAttemptStatus {
    if (attempt.state === "committed") return "saved";
    if (attempt.state === "uncertain") return "uncertain";
    if (attempt.state === "expired") return "expired";
    if (attempt.state === "cancelled") return "cancelled";
    const status = attempt.resultado.status;
    if (
      status === "preview" ||
      status === "saved" ||
      status === "uncertain" ||
      status === "expired" ||
      status === "cancelled" ||
      status === "revoked" ||
      status === "existing" ||
      status === "wrong_account" ||
      status === "pending"
    ) {
      return status;
    }
    return "preview";
  }

  private async serialize<T>(personaId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(personaId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = previous.then(() => gate);
    this.locks.set(personaId, queued);
    await previous;
    try {
      return await action();
    } finally {
      release();
      if (this.locks.get(personaId) === queued) this.locks.delete(personaId);
    }
  }
}
