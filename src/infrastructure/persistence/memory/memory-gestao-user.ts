import { randomUUID } from "node:crypto";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import {
  gestaoConsentSelectionSchema,
  gestaoTokenGrantPayloadSchema,
  type GestaoAccountLink,
  type GestaoAccountLinkStatus,
  type GestaoConsent,
  type GestaoConsentSelection,
  type GestaoOriginatorKind,
  type GestaoProfile,
  type GestaoTokenGrant,
  type GestaoTokenGrantPayload,
  type GestaoUserAudit,
  type GestaoUserIdentity,
  type GestaoUserOauthRecord,
  type GestaoUserToken,
} from "../../../domain/persona-v2/gestao-persistence.js";
import type {
  GestaoCredentialRepositoryPort,
  GestaoCredentialStore,
  GestaoVinculoCredentialStore,
} from "../../../domain/ports/gestao-credential.port.js";

interface OauthRow extends GestaoUserOauthRecord {
  conteudo: string;
}

const cloneToken = (row: GestaoUserToken): GestaoUserToken => ({ ...row });
const cloneOauth = (row: OauthRow): GestaoUserOauthRecord => ({ ...row });
const cloneGrant = (row: GestaoTokenGrant): GestaoTokenGrant => ({
  ...row,
  payload: {
    ...row.payload,
    actions: [...row.payload.actions],
    agentIds: [...row.payload.agentIds],
  },
});

class MemoryGestaoVinculoStore implements GestaoVinculoCredentialStore {
  constructor(
    private readonly links: Map<string, GestaoAccountLink>,
    private readonly grants: Map<string, GestaoTokenGrant>,
    private readonly consents: Map<string, GestaoConsent>,
  ) {}

  async saveAccountLink(value: {
    id: string;
    personaId: string;
    hubOrigin: string;
    hubClientId: string;
    version: number;
    status?: GestaoAccountLinkStatus;
  }): Promise<GestaoAccountLink> {
    const row: GestaoAccountLink = {
      id: value.id,
      personaId: value.personaId,
      hubOrigin: value.hubOrigin,
      hubClientId: value.hubClientId,
      version: value.version,
      status: value.status ?? "active",
      linkedAt: new Date(),
      unlinkedAt: null,
    };
    this.links.set(value.id, row);
    return { ...row };
  }

  async unlinkAccount(
    personaId: string,
    linkId: string,
    expectedVersion: number,
    now: Date,
  ): Promise<void> {
    const row = this.links.get(linkId);
    if (!row) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Vínculo de conta mudou ou já foi desfeito.");
    }
    if (row.personaId !== personaId || row.version !== expectedVersion || row.status !== "active") {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Vínculo de conta mudou ou já foi desfeito.");
    }
    this.links.set(linkId, {
      ...row,
      status: "unlinked",
      unlinkedAt: now,
      version: row.version + 1,
    });
    for (const grant of this.grants.values()) {
      if (grant.personaId === personaId && grant.accountLinkId === linkId && !grant.revokedAt) {
        this.grants.set(grant.id, { ...grant, revokedAt: now });
      }
    }
  }

  async listAccountLinks(personaId: string): Promise<readonly GestaoAccountLink[]> {
    return [...this.links.values()]
      .filter((row) => row.personaId === personaId)
      .map((row) => ({ ...row }));
  }

  async saveGrant(value: {
    id: string;
    profile: GestaoProfile;
    originatorKind: GestaoOriginatorKind;
    originatorId: string;
    originatorVersion: number;
    personaId: string | null;
    userId: string | null;
    accountLinkId: string | null;
    payload: GestaoTokenGrantPayload;
    expiresAt: Date | null;
  }): Promise<GestaoTokenGrant> {
    const payload = gestaoTokenGrantPayloadSchema.parse(value.payload);
    if (
      payload.profile !== value.profile ||
      payload.originatorKind !== value.originatorKind ||
      payload.originatorId !== value.originatorId ||
      payload.originatorVersion !== value.originatorVersion ||
      payload.accountLinkId !== (value.accountLinkId ?? undefined)
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Concessão de gestão inconsistente.");
    }
    if (this.grants.has(value.id)) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Concessão de gestão já existe.");
    }
    const row: GestaoTokenGrant = {
      id: value.id,
      profile: value.profile,
      originatorKind: value.originatorKind,
      originatorId: value.originatorId,
      originatorVersion: value.originatorVersion,
      personaId: value.personaId,
      userId: value.userId,
      accountLinkId: value.accountLinkId,
      payload,
      expiresAt: value.expiresAt,
      revokedAt: null,
    };
    this.grants.set(value.id, row);
    return cloneGrant(row);
  }

  async grant(id: string): Promise<GestaoTokenGrant | null> {
    const row = this.grants.get(id);
    return row ? cloneGrant(row) : null;
  }

  async grantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    originatorVersion: number,
  ): Promise<readonly GestaoTokenGrant[]> {
    return [...this.grants.values()]
      .filter(
        (row) =>
          row.originatorKind === originatorKind &&
          row.originatorId === originatorId &&
          row.originatorVersion === originatorVersion,
      )
      .map(cloneGrant);
  }

  async revokeGrantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number> {
    let count = 0;
    for (const grant of this.grants.values()) {
      if (
        grant.originatorKind === originatorKind &&
        grant.originatorId === originatorId &&
        !grant.revokedAt
      ) {
        this.grants.set(grant.id, { ...grant, revokedAt: now });
        count += 1;
      }
    }
    return count;
  }

  async revokeGrant(id: string, now: Date): Promise<void> {
    const row = this.grants.get(id);
    if (!row) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão de gestão indisponível.");
    }
    if (!row.revokedAt) {
      this.grants.set(id, { ...row, revokedAt: now });
    }
  }

  async saveConsent(value: {
    id: string;
    profile: GestaoProfile;
    originatorKind: GestaoOriginatorKind;
    originatorId: string;
    originatorVersion: number;
    selection: GestaoConsentSelection;
    expiresAt: Date | null;
  }): Promise<GestaoConsent> {
    const selection = gestaoConsentSelectionSchema.parse(value.selection);
    const row: GestaoConsent = {
      id: value.id,
      profile: value.profile,
      originatorKind: value.originatorKind,
      originatorId: value.originatorId,
      originatorVersion: value.originatorVersion,
      selection,
      expiresAt: value.expiresAt,
      revokedAt: null,
    };
    this.consents.set(value.id, row);
    return { ...row, selection: { ...selection } };
  }

  async consent(id: string): Promise<GestaoConsent | null> {
    const row = this.consents.get(id);
    return row ? { ...row, selection: { ...row.selection } } : null;
  }

  async grantsForAccountLink(accountLinkId: string): Promise<readonly GestaoTokenGrant[]> {
    return [...this.grants.values()].filter((grant) => grant.accountLinkId === accountLinkId);
  }
  async consentsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    originatorVersion: number,
  ): Promise<readonly GestaoConsent[]> {
    return [...this.consents.values()].filter(
      (row) =>
        row.originatorKind === originatorKind &&
        row.originatorId === originatorId &&
        row.originatorVersion === originatorVersion,
    );
  }
  async revokeConsentsForAccountLink(accountLinkId: string, now: Date): Promise<number> {
    let count = 0;
    for (const [id, row] of this.consents) {
      if (row.revokedAt !== null) {
        continue;
      }
      const remaining = row.selection.entries.filter(
        (entry) => entry.accountLinkId !== accountLinkId,
      );
      if (remaining.length === row.selection.entries.length) {
        continue;
      }
      count += 1;
      if (remaining.length === 0) {
        this.consents.set(id, {
          ...row,
          revokedAt: now,
          selection: gestaoConsentSelectionSchema.parse({ entries: [] }),
        });
        continue;
      }
      this.consents.set(id, { ...row, selection: { entries: remaining } });
    }
    return count;
  }
  async revokeConsentsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number> {
    let count = 0;
    for (const consent of this.consents.values()) {
      if (
        consent.originatorKind === originatorKind &&
        consent.originatorId === originatorId &&
        !consent.revokedAt
      ) {
        this.consents.set(consent.id, { ...consent, revokedAt: now });
        count += 1;
      }
    }
    return count;
  }
}

class MemoryGestaoUserStore implements GestaoCredentialStore {
  constructor(
    private readonly users: Map<string, GestaoUserIdentity>,
    private readonly tokens: Map<string, GestaoUserToken>,
    private readonly oauthRows: Map<string, OauthRow>,
    private readonly audits: GestaoUserAudit[],
    private readonly vinculos: MemoryGestaoVinculoStore,
    private readonly now: () => Date,
  ) {}

  async saveUser(value: GestaoUserIdentity): Promise<GestaoUserIdentity> {
    const existing = [...this.users.values()].find(
      (row) => row.hubOrigin === value.hubOrigin && row.hubUserId === value.hubUserId,
    );
    if (existing) return { ...existing };
    this.users.set(value.id, { ...value });
    return { ...value };
  }

  async user(id: string): Promise<GestaoUserIdentity | null> {
    const row = this.users.get(id);
    return row ? { ...row } : null;
  }

  async userByHub(hubOrigin: string, hubUserId: string): Promise<GestaoUserIdentity | null> {
    const row = [...this.users.values()].find(
      (item) => item.hubOrigin === hubOrigin && item.hubUserId === hubUserId,
    );
    return row ? { ...row } : null;
  }

  async issueToken(value: {
    id: string;
    userId: string;
    name: string;
    tokenHash: string;
    expiresAt: Date | null;
  }): Promise<GestaoUserToken> {
    if ([...this.tokens.values()].some((row) => row.tokenHash === value.tokenHash)) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Token de gestão indisponível.");
    }
    const row: GestaoUserToken = {
      id: value.id,
      userId: value.userId,
      name: value.name,
      tokenHash: value.tokenHash,
      authorizationVersion: 1,
      expiresAt: value.expiresAt,
      revokedAt: null,
    };
    this.tokens.set(value.id, row);
    await this.recordAudit({
      userId: value.userId,
      evento: "gestao.token.issued",
      origem: "admin",
      sucesso: true,
    });
    return cloneToken(row);
  }

  async token(id: string): Promise<GestaoUserToken | null> {
    const row = this.tokens.get(id);
    return row ? cloneToken(row) : null;
  }

  async listTokens(userId: string): Promise<readonly GestaoUserToken[]> {
    return [...this.tokens.values()].filter((row) => row.userId === userId).map(cloneToken);
  }

  async tokenByHash(tokenHash: string): Promise<GestaoUserToken | null> {
    const row = [...this.tokens.values()].find((item) => item.tokenHash === tokenHash);
    return row ? cloneToken(row) : null;
  }

  async changeToken(
    token: Pick<GestaoUserToken, "id" | "userId" | "name" | "expiresAt">,
    expectedVersion: number,
    tokenHash?: string,
  ): Promise<GestaoUserToken> {
    const row = this.tokens.get(token.id);
    if (!row) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Token de gestão mudou ou foi revogado.");
    }
    if (
      row.userId !== token.userId ||
      row.authorizationVersion !== expectedVersion ||
      row.revokedAt
    ) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Token de gestão mudou ou foi revogado.");
    }
    if (
      tokenHash &&
      [...this.tokens.values()].some((item) => item.tokenHash === tokenHash && item.id !== row.id)
    ) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Token de gestão indisponível.");
    }
    const next: GestaoUserToken = {
      ...row,
      name: token.name,
      expiresAt: token.expiresAt,
      tokenHash: tokenHash ?? row.tokenHash,
      authorizationVersion: row.authorizationVersion + 1,
    };
    this.tokens.set(row.id, next);
    await this.revokeOriginator(row.id);
    await this.recordAudit({
      userId: token.userId,
      evento: tokenHash ? "gestao.token.rotated" : "gestao.token.updated",
      origem: "admin",
      sucesso: true,
    });
    return cloneToken(next);
  }

  async revokeToken(userId: string, tokenId: string, now: Date): Promise<void> {
    const row = this.tokens.get(tokenId);
    if (!row) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão indisponível.");
    }
    if (row.userId !== userId) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão indisponível.");
    }
    if (!row.revokedAt) {
      this.tokens.set(tokenId, {
        ...row,
        revokedAt: now,
        authorizationVersion: row.authorizationVersion + 1,
      });
      await this.revokeOriginator(tokenId);
    }
    await this.recordAudit({
      userId,
      evento: "gestao.token.revoked",
      origem: "admin",
      sucesso: true,
    });
  }

  private async revokeOriginator(tokenId: string): Promise<void> {
    const now = this.now();
    await this.vinculos.revokeGrantsForOriginator("gestao_token", tokenId, now);
    await this.vinculos.revokeConsentsForOriginator("gestao_token", tokenId, now);
  }

  async saveOauth(value: {
    idHash: string;
    userId: string | null;
    grantId: string | null;
    tipo: GestaoUserOauthRecord["tipo"];
    expiresAt: Date;
    conteudo: string;
  }): Promise<void> {
    if (this.oauthRows.has(value.idHash)) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Registro OAuth de gestão já existe.");
    }
    if (value.grantId !== null && value.userId === null) {
      throw new PersonaV2Error("INVALID_PLAN", "Registro OAuth de gestão inconsistente.");
    }
    if (value.tipo !== "transaction" && (value.userId === null || value.grantId === null)) {
      throw new PersonaV2Error("INVALID_PLAN", "Registro OAuth de gestão inconsistente.");
    }
    this.oauthRows.set(value.idHash, {
      idHash: value.idHash,
      userId: value.userId,
      grantId: value.grantId,
      tipo: value.tipo,
      expiresAt: value.expiresAt,
      consumedAt: null,
      conteudo: value.conteudo,
    });
  }

  async currentRefreshes(userId: string, now: Date): Promise<readonly GestaoUserOauthRecord[]> {
    return [...this.oauthRows.values()]
      .filter(
        (row) =>
          row.userId === userId &&
          row.tipo === "refresh_token" &&
          !row.consumedAt &&
          row.expiresAt > now,
      )
      .map(cloneOauth);
  }

  async oauth(idHash: string): Promise<GestaoUserOauthRecord | null> {
    const row = this.oauthRows.get(idHash);
    return row ? cloneOauth(row) : null;
  }

  async consumeOauth(idHash: string, now: Date): Promise<GestaoUserOauthRecord | null> {
    const row = this.oauthRows.get(idHash);
    if (!row || row.consumedAt || row.expiresAt <= now) return null;
    const consumed = { ...row, consumedAt: now };
    this.oauthRows.set(idHash, consumed);
    return cloneOauth(consumed);
  }

  async recordAudit(value: {
    userId: string;
    evento: string;
    origem: string;
    sucesso: boolean;
  }): Promise<GestaoUserAudit> {
    const row: GestaoUserAudit = {
      id: randomUUID(),
      userId: value.userId,
      evento: value.evento,
      origem: value.origem,
      sucesso: value.sucesso,
      createdAt: this.now(),
    };
    this.audits.push(row);
    return { ...row };
  }

  async listAudit(userId: string): Promise<readonly GestaoUserAudit[]> {
    return this.audits.filter((row) => row.userId === userId).map((row) => ({ ...row }));
  }
}

export class MemoryGestaoCredentialRepository implements GestaoCredentialRepositoryPort {
  private readonly users = new Map<string, GestaoUserIdentity>();
  private readonly tokens = new Map<string, GestaoUserToken>();
  private readonly oauth = new Map<string, OauthRow>();
  private readonly audits: GestaoUserAudit[] = [];
  private readonly links = new Map<string, GestaoAccountLink>();
  private readonly grants = new Map<string, GestaoTokenGrant>();
  private readonly consents = new Map<string, GestaoConsent>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly now: () => Date = () => new Date()) {}

  transaction<T>(
    locks: { readonly userIds: readonly string[] },
    action: (
      store: GestaoCredentialStore & { readonly vinculos: GestaoVinculoCredentialStore },
    ) => Promise<T>,
  ): Promise<T> {
    void locks;
    const run = this.queue.then(async () => {
      const vinculos = new MemoryGestaoVinculoStore(this.links, this.grants, this.consents);
      const store = Object.assign(
        new MemoryGestaoUserStore(
          this.users,
          this.tokens,
          this.oauth,
          this.audits,
          vinculos,
          this.now,
        ),
        { vinculos },
      );
      return action(store);
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
