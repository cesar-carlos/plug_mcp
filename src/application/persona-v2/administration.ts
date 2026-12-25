import { DomainError } from "../../domain/errors/domain-error.js";
import type {
  PersonaServices,
  AdministrativeSession,
  PersonaTransaction,
} from "../../domain/ports/persona-v2.port.js";
import type { PersonaBrowserCommitGuard } from "../../domain/ports/persona-security.port.js";
import {
  PersonaV2Error,
  type Persona,
  type Permissions,
  type ManagedPersonaToken,
} from "../../domain/persona-v2/model.js";
import { permissionsContainedBy } from "../../domain/persona-v2/authorization.js";
import { pareceSegredoEmTexto } from "../../domain/entities/parece-segredo.js";
import type { Dialeto } from "../../domain/entities/dialeto.js";
import type { Source } from "../../domain/persona-v2/model.js";
import { sourceRestrictionsSchema } from "../../domain/persona-v2/source-restrictions.js";
import {
  sourceConfirmationSchema,
  sourceReplacementSchema,
  sourceVerifySchema,
} from "./source-registration.js";
import type { GestaoFonteCadastro, GestaoFonteAttemptView } from "./gestao-fonte-cadastro.js";

interface SourceRegistration {
  expectedClientId?: string;
  expectedIdentityHash?: string;
  personaId: string;
  name: string;
  purpose: string;
  environment: string;
  agentId: string;
  database?: string;
  dialect: Exclude<Dialeto, "firebird">;
  email: string;
  password: string;
  clientToken: string;
  rowRestrictions?: readonly unknown[];
}

export class PersonaAdministration {
  private readonly refreshLocks = new Map<string, Promise<unknown>>();
  constructor(
    private readonly services: PersonaServices,
    private readonly fonteCadastro?: GestaoFonteCadastro,
  ) {}

  async login(email: string, password: string): Promise<{ sessionId: string; expiresAt: Date }> {
    const s = this.services;
    const tokens = await s.ownerAuth.login(email, password);
    const profile = await s.ownerAuth.profile(tokens.accessToken);
    if (!profile.active) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Client responsável inativo.");
    }
    const owner = await s.repository.transaction({ personaIds: [], tokenIds: [] }, (tx) =>
      tx.owner(s.ownerAuth.hubOrigin, profile.clientId),
    );
    const expiresAt = new Date(s.now().getTime() + 15 * 60 * 1000);
    const sessionId = s.sessions.create({
      owner,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      refreshVersion: 0,
      expiresAt,
    });
    return { sessionId, expiresAt };
  }

  async validateSession(sessionId: string): Promise<AdministrativeSession> {
    const s = this.services;
    const session = s.sessions.find(sessionId, s.now());
    if (!session) {
      throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
    }
    try {
      const profile = await s.ownerAuth.profile(session.accessToken);
      if (
        !profile.active ||
        profile.clientId !== session.owner.hubClientId ||
        s.ownerAuth.hubOrigin !== session.owner.hubOrigin ||
        session.expiresAt <= s.now()
      ) {
        s.sessions.remove(sessionId);
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Identidade administrativa revogada.");
      }
      return session;
    } catch (error) {
      if (error instanceof PersonaV2Error) throw error;
      if (
        !(error instanceof DomainError) ||
        (error.code !== "UNAUTHENTICATED" && error.code !== "USER_AUTH_EXPIRED")
      ) {
        throw error;
      }
      const renewed = await this.renewClientAccess(sessionId);
      if (!renewed) {
        s.sessions.remove(sessionId);
        throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Identidade administrativa revogada.");
      }
      return renewed;
    }
  }

  async createPersona(
    sessionId: string,
    input: { name: string; specialty: string; instructions: string },
  ): Promise<Persona> {
    const s = this.services;
    const session = await this.validateSession(sessionId);
    if (
      !input.name.trim() ||
      input.name.length > 200 ||
      !input.specialty.trim() ||
      input.specialty.length > 5000 ||
      input.instructions.length > 20000 ||
      pareceSegredoEmTexto(`${input.name}\n${input.specialty}\n${input.instructions}`)
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Dados da persona inválidos ou contêm segredos.");
    }
    const persona: Persona = {
      id: s.crypto.randomId(),
      ownerId: session.owner.id,
      name: input.name.trim(),
      specialty: input.specialty.trim(),
      instructions: input.instructions,
      active: true,
      authorizationVersion: 1,
    };
    await s.repository.transaction({ personaIds: [], tokenIds: [] }, async (tx) => {
      await tx.setAdministrativeActor(session.owner.id);
      await tx.createPersona(persona);
      this.assertSessionTime(session);
    });
    return persona;
  }

  async listPersonas(sessionId: string): Promise<readonly Persona[]> {
    const session = await this.validateSession(sessionId);
    return this.services.repository.transaction({ personaIds: [], tokenIds: [] }, (tx) =>
      tx.listPersonas(session.owner.id),
    );
  }

  async addSource(
    sessionId: string,
    input: SourceRegistration,
    guard?: PersonaBrowserCommitGuard,
  ): Promise<Source> {
    return this.createSource(sessionId, input, guard);
  }

  async verifyProtectedSource(
    sessionId: string,
    personaId: string,
    raw: unknown,
  ): Promise<GestaoFonteAttemptView> {
    const cadastro = this.requireFonteCadastro();
    return cadastro.verify(sessionId, personaId, sourceVerifySchema.parse(raw));
  }

  async confirmProtectedSource(
    sessionId: string,
    personaId: string,
    raw: unknown,
  ): Promise<GestaoFonteAttemptView> {
    const cadastro = this.requireFonteCadastro();
    return cadastro.confirm(sessionId, personaId, sourceConfirmationSchema.parse(raw));
  }

  async sourceRegistrationAttempt(
    sessionId: string,
    personaId: string,
    attemptId: string,
  ): Promise<GestaoFonteAttemptView> {
    return this.requireFonteCadastro().readAttempt(sessionId, personaId, attemptId);
  }

  async listSourceRegistrationAttempts(
    sessionId: string,
    personaId: string,
  ): Promise<readonly GestaoFonteAttemptView[]> {
    return this.requireFonteCadastro().listAttempts(sessionId, personaId);
  }

  private requireFonteCadastro(): GestaoFonteCadastro {
    if (!this.fonteCadastro) {
      throw new PersonaV2Error(
        "CAPABILITY_UNAVAILABLE",
        "Cadastro protegido de fonte indisponível nesta instância.",
      );
    }
    return this.fonteCadastro;
  }

  async replaceSource(
    sessionId: string,
    personaId: string,
    sourceId: string,
    raw: unknown,
  ): Promise<Source> {
    const input = sourceReplacementSchema.parse(raw);
    return this.createSource(sessionId, { ...input.source, personaId }, undefined, {
      sourceId,
      expectedVersion: input.expectedVersion,
    });
  }

  private async createSource(
    sessionId: string,
    input: SourceRegistration,
    guard?: PersonaBrowserCommitGuard,
    replacement?: { sourceId: string; expectedVersion: number },
  ): Promise<Source> {
    const s = this.services;
    const session = await this.validateSession(sessionId);
    if (!s.sourceVerifier) {
      throw new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Verificador de fontes indisponível.");
    }
    const rowRestrictions = sourceRestrictionsSchema.parse(input.rowRestrictions ?? []);
    // Check ownership before sending credentials anywhere; repeat under lock after network.
    await s.repository.transaction({ personaIds: [input.personaId], tokenIds: [] }, async (tx) => {
      const persona = await tx.findPersona(input.personaId);
      if (!persona?.active || persona.ownerId !== session.owner.id) {
        throw new PersonaV2Error(
          "AUTHORIZATION_DENIED",
          "Persona indisponível para este responsável.",
        );
      }
      if (pareceSegredoEmTexto(`${input.name}\n${input.purpose}\n${input.environment}`)) {
        throw new PersonaV2Error(
          "INVALID_PLAN",
          "Metadados de fonte contêm segredo; utilize os campos de credencial.",
        );
      }
      if (replacement) await this.replacementSource(tx, input.personaId, replacement);
    });
    const verified = await s.sourceVerifier.verify(input);
    if (
      input.expectedIdentityHash &&
      (verified.identityHash !== input.expectedIdentityHash ||
        verified.database !== input.database ||
        verified.dialect !== input.dialect)
    ) {
      throw new PersonaV2Error("STALE_AUTHORIZATION", "A identidade da base mudou após a prévia.");
    }
    if (
      input.expectedClientId &&
      (verified.active !== true || verified.clientId !== input.expectedClientId)
    ) {
      throw new PersonaV2Error(
        "AUTHORIZATION_DENIED",
        "A conta autenticada diverge da conta do pedido.",
      );
    }
    await this.validateSession(sessionId);
    await guard?.beforeWrite();
    return s.repository.transaction({ personaIds: [input.personaId], tokenIds: [] }, async (tx) => {
      await tx.setAdministrativeActor(session.owner.id);
      const persona = await tx.findPersona(input.personaId);
      if (!persona?.active || persona.ownerId !== session.owner.id) {
        throw new PersonaV2Error(
          "AUTHORIZATION_DENIED",
          "Persona indisponível para este responsável.",
        );
      }
      const previous = replacement
        ? await this.replacementSource(tx, input.personaId, replacement)
        : undefined;
      const physicalSourceId = await tx.physicalSource(
        s.crypto.sha256Hex(
          JSON.stringify([new URL(s.ownerAuth.hubOrigin).origin, verified.identityHash]),
        ),
      );
      await guard?.commit(tx);
      const source: Source = {
        id: s.crypto.randomId(),
        personaId: persona.id,
        physicalSourceId,
        name: input.name,
        purpose: input.purpose,
        environment: input.environment,
        agentId: input.agentId,
        database: verified.database,
        dialect: verified.dialect,
        identityHash: verified.identityHash,
        identityVerifiedAt: verified.verifiedAt,
        credentialId: s.crypto.randomId(),
        credentialVersion: 1,
        rowRestrictions,
        authorizationVersion: 1,
        active: true,
        replacedBySourceId: null,
      };
      await tx.addSource(source, {
        emailEnc: s.crypto.encrypt(input.email),
        passwordEnc: s.crypto.encrypt(input.password),
        clientTokenEnc: s.crypto.encrypt(input.clientToken),
      });
      if (input.expectedClientId) {
        if (!tx.gestaoFonte)
          throw new PersonaV2Error(
            "CAPABILITY_UNAVAILABLE",
            "Persistência da identidade da fonte indisponível.",
          );
        await tx.gestaoFonte.saveSourceClient({
          fonteId: source.id,
          personaId: source.personaId,
          hubOrigin: s.ownerAuth.hubOrigin,
          hubClientId: input.expectedClientId,
          identityRevision: 1,
          verifiedAt: new Date(verified.verifiedAt),
        });
      }
      if (previous && replacement)
        await tx.replaceSource(previous, source.id, replacement.expectedVersion);
      await guard?.finish(tx, source.id);
      this.assertSessionTime(session);
      return source;
    });
  }

  private async replacementSource(
    tx: PersonaTransaction,
    personaId: string,
    input: { sourceId: string; expectedVersion: number },
  ): Promise<Source> {
    const source = (await tx.listSources(personaId)).find((s) => s.id === input.sourceId);
    if (!source)
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Vínculo indisponível para substituição.");
    if (source.authorizationVersion !== input.expectedVersion)
      throw new PersonaV2Error("OPERATION_CONFLICT", "Fonte mudou; revise a substituição.");
    if (source.replacedBySourceId)
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Vínculo indisponível para substituição.");
    return source;
  }

  async listSources(sessionId: string, personaId: string): Promise<readonly Source[]> {
    const session = await this.validateSession(sessionId);
    return this.services.repository.transaction(
      { personaIds: [personaId], tokenIds: [] },
      async (tx) => {
        const persona = await tx.findPersona(personaId);
        if (!persona?.active || persona.ownerId !== session.owner.id) {
          throw new PersonaV2Error(
            "AUTHORIZATION_DENIED",
            "Persona indisponível para este responsável.",
          );
        }
        return tx.listSources(personaId);
      },
    );
  }

  async issueToken(
    sessionId: string,
    input: {
      personaId: string;
      name: string;
      permissions: Permissions;
      delegation: Permissions;
      expiresAt: Date | null;
    },
  ): Promise<{ tokenId: string; bearer: string }> {
    const s = this.services;
    const session = await this.validateSession(sessionId);
    if (
      !input.name.trim() ||
      input.name.length > 200 ||
      pareceSegredoEmTexto(input.name) ||
      (input.expiresAt !== null && input.expiresAt <= s.now()) ||
      !permissionsContainedBy(input.delegation, input.permissions)
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Concessão ou prazo inválidos.");
    }
    const bearer = s.crypto.randomToken(32);
    const tokenId = s.crypto.randomId();
    await s.repository.transaction({ personaIds: [input.personaId], tokenIds: [] }, async (tx) => {
      await tx.setAdministrativeActor(session.owner.id);
      const persona = await tx.findPersona(input.personaId);
      if (!persona?.active || persona.ownerId !== session.owner.id) {
        throw new PersonaV2Error(
          "AUTHORIZATION_DENIED",
          "Persona indisponível para este responsável.",
        );
      }
      await tx.issueToken(
        {
          id: tokenId,
          personaId: persona.id,
          tokenHash: s.crypto.sha256Hex(bearer),
          expiresAt: input.expiresAt,
          revokedAt: null,
          authorizationVersion: 1,
          permissions: input.permissions,
          delegation: input.delegation,
        },
        input.name,
      );
      this.assertSessionTime(session);
    });
    return { tokenId, bearer };
  }

  private assertSessionTime(session: AdministrativeSession): void {
    if (session.expiresAt <= this.services.now()) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão expirou antes da gravação.");
    }
  }

  async listTokens(sessionId: string, personaId: string): Promise<readonly ManagedPersonaToken[]> {
    const session = await this.validateSession(sessionId);
    return this.services.repository.transaction(
      { personaIds: [personaId], tokenIds: [] },
      async (tx) => {
        const persona = await tx.findPersona(personaId);
        if (persona?.ownerId !== session.owner.id)
          throw new PersonaV2Error(
            "AUTHORIZATION_DENIED",
            "Persona indisponível para este responsável.",
          );
        const tokens = await tx.listTokens(personaId);
        this.assertSessionTime(session);
        return tokens;
      },
    );
  }

  async changeToken(
    sessionId: string,
    input: {
      personaId: string;
      tokenId: string;
      expectedVersion: number;
      name: string;
      expiresAt: Date | null;
      permissions: Permissions;
      delegation: Permissions;
    },
    rotate = false,
  ): Promise<{ tokenId: string; bearer?: string }> {
    const s = this.services,
      session = await this.validateSession(sessionId);
    if (
      !input.name.trim() ||
      input.name.length > 200 ||
      pareceSegredoEmTexto(input.name) ||
      (input.expiresAt !== null &&
        (!Number.isFinite(input.expiresAt.getTime()) || input.expiresAt <= s.now())) ||
      !permissionsContainedBy(input.delegation, input.permissions)
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Concessão ou prazo inválidos.");
    }
    const bearer = rotate ? s.crypto.randomToken(32) : undefined;
    await s.repository.transaction(
      { personaIds: [input.personaId], tokenIds: [input.tokenId] },
      async (tx) => {
        await tx.setAdministrativeActor(session.owner.id);
        const persona = await tx.findPersona(input.personaId);
        if (!persona?.active || persona.ownerId !== session.owner.id)
          throw new PersonaV2Error(
            "AUTHORIZATION_DENIED",
            "Persona indisponível para este responsável.",
          );
        const token = (await tx.listTokens(input.personaId)).find((t) => t.id === input.tokenId);
        if (!token || token.revokedAt || token.authorizationVersion !== input.expectedVersion)
          throw new PersonaV2Error(
            "OPERATION_CONFLICT",
            "Token mudou ou foi revogado. Recarregue antes de editar.",
          );
        await tx.changeToken(
          {
            ...token,
            name: input.name.trim(),
            expiresAt: input.expiresAt,
            permissions: input.permissions,
            delegation: input.delegation,
          },
          input.expectedVersion,
          bearer ? s.crypto.sha256Hex(bearer) : undefined,
        );
        this.assertSessionTime(session);
      },
      () => {
        this.assertSessionTime(session);
        return Promise.resolve();
      },
    );
    return { tokenId: input.tokenId, ...(bearer ? { bearer } : {}) };
  }

  async revokeToken(sessionId: string, personaId: string, tokenId: string): Promise<void> {
    const s = this.services;
    const session = await this.validateSession(sessionId);
    await s.repository.transaction({ personaIds: [personaId], tokenIds: [tokenId] }, async (tx) => {
      await tx.setAdministrativeActor(session.owner.id);
      const persona = await tx.findPersona(personaId);
      if (!persona?.active || persona.ownerId !== session.owner.id) {
        throw new PersonaV2Error(
          "AUTHORIZATION_DENIED",
          "Persona indisponível para este responsável.",
        );
      }
      await tx.revokeToken(personaId, tokenId, s.now());
      this.assertSessionTime(session);
    });
  }

  logout(sessionId: string): void {
    this.services.sessions.remove(sessionId);
  }

  async endSession(
    sessionId: string,
  ): Promise<{ local: true; remote: "revoked" | "unconfirmed" | "skipped" }> {
    const s = this.services;
    const session = s.sessions.find(sessionId, s.now());
    s.sessions.remove(sessionId);
    if (!session?.refreshToken || !s.ownerAuth.logout) {
      return { local: true, remote: "skipped" };
    }
    try {
      const revoked = await s.ownerAuth.logout(session.refreshToken);
      return { local: true, remote: revoked ? "revoked" : "unconfirmed" };
    } catch {
      return { local: true, remote: "unconfirmed" };
    }
  }

  private async renewClientAccess(sessionId: string): Promise<AdministrativeSession | null> {
    const s = this.services;
    const key = s.crypto.sha256Hex(sessionId);
    const previous = this.refreshLocks.get(key) ?? Promise.resolve();
    const work = previous.then(
      () => this.rotateClientTokens(sessionId),
      () => this.rotateClientTokens(sessionId),
    );
    this.refreshLocks.set(
      key,
      work.then(
        () => undefined,
        () => undefined,
      ),
    );
    return work;
  }

  private async rotateClientTokens(sessionId: string): Promise<AdministrativeSession | null> {
    const s = this.services;
    const current = s.sessions.find(sessionId, s.now());
    if (!current?.refreshToken || !s.ownerAuth.refresh) return null;
    const tokens = await s.ownerAuth.refresh(current.refreshToken);
    const still = s.sessions.find(sessionId, s.now());
    if (!still) {
      if (tokens?.refreshToken) await s.ownerAuth.logout?.(tokens.refreshToken);
      return null;
    }
    if (!tokens?.accessToken || !tokens.refreshToken) return null;
    const profile = await s.ownerAuth.profile(tokens.accessToken);
    if (
      !profile.active ||
      profile.clientId !== still.owner.hubClientId ||
      s.ownerAuth.hubOrigin !== still.owner.hubOrigin
    ) {
      await s.ownerAuth.logout?.(tokens.refreshToken);
      s.sessions.remove(sessionId);
      return null;
    }
    const next: AdministrativeSession = {
      ...still,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      refreshVersion: (still.refreshVersion ?? 0) + 1,
    };
    if (!s.sessions.replace(sessionId, next, s.now())) {
      await s.ownerAuth.logout?.(tokens.refreshToken);
      return null;
    }
    return next;
  }
}
