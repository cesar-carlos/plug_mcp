import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import type { GestaoPersonaVinculoStore } from "../../../domain/ports/gestao-persona-vinculo.port.js";
import {
  gestaoTokenGrantPayloadSchema,
  parseGestaoConsentSelection,
  type GestaoAccountLink,
  type GestaoAccountLinkStatus,
  type GestaoConsent,
  type GestaoConsentSelection,
  type GestaoOriginatorKind,
  type GestaoProfile,
  type GestaoTokenGrant,
  type GestaoTokenGrantPayload,
} from "../../../domain/persona-v2/gestao-persistence.js";

/**
 * Adaptador em memória de M05. UNIQUE de vínculo ativo é de aplicação:
 * 0059 só tem UNIQUE(persona_id, hub_origin, hub_client_id, version).
 * Unlink revoga grants e remove a conta dos consentimentos.
 */
export class MemoryGestaoVinculoStore implements GestaoPersonaVinculoStore {
  private readonly links = new Map<string, GestaoAccountLink>();
  private readonly grants = new Map<string, GestaoTokenGrant>();
  private readonly consents = new Map<string, GestaoConsent>();

  async saveAccountLink(value: {
    id: string;
    personaId: string;
    hubOrigin: string;
    hubClientId: string;
    version: number;
    status?: GestaoAccountLinkStatus;
  }): Promise<GestaoAccountLink> {
    const status = value.status ?? "active";
    if (this.links.has(value.id)) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Vínculo de conta já existe.");
    }
    if (status === "active") {
      for (const existing of this.links.values()) {
        if (
          existing.personaId === value.personaId &&
          existing.hubOrigin === value.hubOrigin &&
          existing.hubClientId === value.hubClientId &&
          existing.status === "active"
        ) {
          throw new PersonaV2Error(
            "OPERATION_CONFLICT",
            "Já existe um vínculo ativo desta conta nesta persona. UNIQUE ativo não está em 0059; o integrador deve enforce na aplicação ou em migração futura.",
          );
        }
      }
    }
    const row: GestaoAccountLink = {
      id: value.id,
      personaId: value.personaId,
      hubOrigin: value.hubOrigin,
      hubClientId: value.hubClientId,
      version: value.version,
      status,
      linkedAt: new Date(),
      unlinkedAt: null,
    };
    this.links.set(row.id, row);
    return row;
  }

  async unlinkAccount(
    personaId: string,
    linkId: string,
    expectedVersion: number,
    now: Date,
  ): Promise<void> {
    const link = this.links.get(linkId);
    if (
      link?.personaId !== personaId ||
      link?.version !== expectedVersion ||
      link?.status !== "active"
    ) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Vínculo de conta mudou ou já foi desfeito.");
    }
    this.links.set(linkId, {
      ...link,
      status: "unlinked",
      unlinkedAt: now,
      version: link.version + 1,
    });
    for (const [id, grant] of this.grants) {
      if (
        grant.personaId === personaId &&
        grant.accountLinkId === linkId &&
        grant.revokedAt === null
      ) {
        this.grants.set(id, { ...grant, revokedAt: now });
      }
    }
    await this.revokeConsentsForAccountLink(linkId, now);
  }

  async listAccountLinks(personaId: string): Promise<readonly GestaoAccountLink[]> {
    return [...this.links.values()]
      .filter((link) => link.personaId === personaId)
      .sort((left, right) => left.id.localeCompare(right.id));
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
    if (value.accountLinkId !== null) {
      const duplicate = [...this.grants.values()].some(
        (grant) =>
          grant.revokedAt === null &&
          grant.originatorKind === value.originatorKind &&
          grant.originatorId === value.originatorId &&
          grant.originatorVersion === value.originatorVersion &&
          grant.accountLinkId === value.accountLinkId,
      );
      if (duplicate) {
        throw new PersonaV2Error(
          "INVALID_PLAN",
          "Entradas de gestão duplicadas ou conflitantes para o mesmo vínculo.",
        );
      }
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
    this.grants.set(row.id, row);
    return row;
  }

  async grant(id: string): Promise<GestaoTokenGrant | null> {
    return this.grants.get(id) ?? null;
  }

  async grantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    originatorVersion: number,
  ): Promise<readonly GestaoTokenGrant[]> {
    return [...this.grants.values()].filter(
      (grant) =>
        grant.originatorKind === originatorKind &&
        grant.originatorId === originatorId &&
        grant.originatorVersion === originatorVersion,
    );
  }

  async grantsForAccountLink(accountLinkId: string): Promise<readonly GestaoTokenGrant[]> {
    return [...this.grants.values()].filter((grant) => grant.accountLinkId === accountLinkId);
  }

  async revokeGrantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number> {
    let count = 0;
    for (const [id, grant] of this.grants) {
      if (
        grant.originatorKind === originatorKind &&
        grant.originatorId === originatorId &&
        grant.revokedAt === null
      ) {
        this.grants.set(id, { ...grant, revokedAt: now });
        count += 1;
      }
    }
    return count;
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
    const selection = parseGestaoConsentSelection(value.selection);
    if (this.consents.has(value.id)) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Consentimento de gestão já existe.");
    }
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
    this.consents.set(row.id, row);
    return row;
  }

  async consent(id: string): Promise<GestaoConsent | null> {
    return this.consents.get(id) ?? null;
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

  async revokeConsentsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number> {
    let count = 0;
    for (const [id, row] of this.consents) {
      if (
        row.originatorKind === originatorKind &&
        row.originatorId === originatorId &&
        row.revokedAt === null
      ) {
        this.consents.set(id, { ...row, revokedAt: now });
        count += 1;
      }
    }
    return count;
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
          selection: parseGestaoConsentSelection({ entries: [] }),
        });
        continue;
      }
      this.consents.set(id, { ...row, selection: { entries: remaining } });
    }
    return count;
  }
}
