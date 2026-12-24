import type { GestaoPersonaVinculoStore } from "../../domain/ports/gestao-persona-vinculo.port.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import type { AdministrativePermission, ConsumerIdentity } from "../../domain/persona-v2/model.js";
import {
  assertGestaoDelegation,
  assertNoAccountManagementInAdministrative,
  consentToAuthorizations,
  emptyGestaoConsent,
  encodeGrantActions,
  gestaoActionsFromAdministrative,
  gestaoPermissionsContainedBy,
  grantsToAuthorizations,
  intersectGestaoAuthorization,
  minGestaoExpiry,
  normalizeGestaoGrantInput,
  type GestaoVinculoAuthorization,
  type GestaoVinculoGrantInput,
} from "../../domain/persona-v2/gestao-authorization.js";
import {
  parseGestaoConsentSelection,
  type GestaoAccountLink,
  type GestaoAction,
  type GestaoConsent,
  type GestaoConsentSelection,
  type GestaoOriginatorKind,
  type GestaoProfile,
} from "../../domain/persona-v2/gestao-persistence.js";

export interface GestaoOriginatorRef {
  readonly kind: GestaoOriginatorKind;
  readonly id: string;
  readonly version: number;
  readonly personaId: string;
  readonly profile?: GestaoProfile;
}

/** Owner assignment has no parent teto; child writers must pass the issuer originator. */
export const GESTAO_OWNER_ISSUER = "owner" as const;
export type GestaoGrantIssuer = GestaoOriginatorRef | typeof GESTAO_OWNER_ISSUER;

export interface GestaoEffectiveQuery {
  readonly originator: GestaoOriginatorRef;
  /** When true, omitted/empty consent grants zero management. Manual Bearer uses token ∩ vínculos. */
  readonly oauthConsent: boolean;
  readonly now: Date;
}

const newId = (): string => crypto.randomUUID();

const hasConsentEntries = (value: unknown): boolean =>
  typeof value === "object" && value !== null && "entries" in value;

const liveConsent = (rows: readonly GestaoConsent[], now: Date): GestaoConsent | null =>
  rows.find((row) => row.revokedAt === null && (row.expiresAt === null || row.expiresAt > now)) ??
  null;

export class GestaoPersonaAuthorization {
  constructor(private readonly store: GestaoPersonaVinculoStore) {}

  async linkAccount(value: {
    id: string;
    personaId: string;
    hubOrigin: string;
    hubClientId: string;
    version?: number;
  }): Promise<GestaoAccountLink> {
    return this.store.saveAccountLink({
      id: value.id,
      personaId: value.personaId,
      hubOrigin: value.hubOrigin,
      hubClientId: value.hubClientId,
      version: value.version ?? 1,
      status: "active",
    });
  }

  async unlinkAccount(
    personaId: string,
    linkId: string,
    expectedVersion: number,
    now: Date,
  ): Promise<void> {
    await this.store.unlinkAccount(personaId, linkId, expectedVersion, now);
    await this.store.revokeConsentsForAccountLink(linkId, now);
  }

  async listAccountLinks(personaId: string): Promise<readonly GestaoAccountLink[]> {
    return this.store.listAccountLinks(personaId);
  }

  async issueGrants(
    originator: GestaoOriginatorRef,
    entries: readonly GestaoVinculoGrantInput[],
    now: Date,
    issuer: GestaoGrantIssuer,
    requestedDelegation: readonly GestaoVinculoGrantInput[] = entries,
  ): Promise<readonly GestaoVinculoAuthorization[]> {
    const links = await this.store.listAccountLinks(originator.personaId);
    const normalized = this.requireEntries(entries, links, now);
    const delegation = this.requireEntries(requestedDelegation, links, now);
    const requestedAuth = this.asAuthorizations(normalized, links);
    const ceiling = issuer === GESTAO_OWNER_ISSUER ? requestedAuth : await this.offer(issuer);
    assertGestaoDelegation(requestedAuth, this.asAuthorizations(delegation, links), ceiling);
    await this.store.revokeGrantsForOriginator(originator.kind, originator.id, now);
    for (const entry of normalized) {
      const link = links.find((item) => item.id === entry.accountLinkId);
      if (link?.status !== "active") {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Vínculo de conta indisponível.");
      }
      if (link.version !== entry.accountLinkVersion) {
        throw new PersonaV2Error(
          "OPERATION_CONFLICT",
          "Vínculo de conta mudou; recarregue antes de conceder.",
        );
      }
      await this.store.saveGrant({
        id: newId(),
        profile: originator.profile ?? "persona",
        originatorKind: originator.kind,
        originatorId: originator.id,
        originatorVersion: originator.version,
        personaId: originator.personaId,
        userId: null,
        accountLinkId: entry.accountLinkId,
        payload: {
          profile: originator.profile ?? "persona",
          originatorKind: originator.kind,
          originatorId: originator.id,
          originatorVersion: originator.version,
          accountLinkId: entry.accountLinkId,
          actions: encodeGrantActions(entry.actions, entry.newAgentIds),
          agentIds: entry.agentIds,
          ...(entry.expiresAt ? { expiresAt: entry.expiresAt.toISOString() } : {}),
        },
        expiresAt: entry.expiresAt ?? null,
      });
    }
    return this.offer(originator);
  }

  async delegateGrants(
    issuer: GestaoOriginatorRef,
    child: GestaoOriginatorRef,
    requested: readonly GestaoVinculoGrantInput[],
    requestedDelegation: readonly GestaoVinculoGrantInput[],
    now: Date,
  ): Promise<readonly GestaoVinculoAuthorization[]> {
    return this.issueGrants(child, requested, now, issuer, requestedDelegation);
  }

  async confirmConsent(
    originator: GestaoOriginatorRef,
    selected: unknown,
    now: Date,
    expiresAt: Date | null = null,
  ): Promise<GestaoConsentSelection> {
    const selection = parseGestaoConsentSelection(selected);
    const offer = await this.offer(originator);
    const links = await this.store.listAccountLinks(originator.personaId);
    const requested = this.consentAuthorizations(selection, links).map((entry) => {
      const ceiling = offer.find((item) => item.accountLinkId === entry.accountLinkId);
      return { ...entry, expiresAt: minGestaoExpiry(entry.expiresAt, ceiling?.expiresAt ?? null) };
    });
    const explicit = selected !== undefined && selected !== null && hasConsentEntries(selected);
    if (explicit && !this.contained(requested, offer)) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Consentimento de gestão excede o token.");
    }
    const effective = intersectGestaoAuthorization(offer, requested, now);
    const persisted: GestaoConsentSelection = {
      entries: effective.map((entry) => ({
        accountLinkId: entry.accountLinkId,
        accountLinkVersion: entry.accountLinkVersion,
        actions: entry.actions,
        agentIds: entry.agentIds,
        newAgentIds: entry.newAgentIds,
        ...(entry.expiresAt ? { expiresAt: entry.expiresAt.toISOString() } : {}),
      })),
    };
    await this.store.revokeConsentsForOriginator(originator.kind, originator.id, now);
    await this.store.saveConsent({
      id: newId(),
      profile: originator.profile ?? "persona",
      originatorKind: originator.kind,
      originatorId: originator.id,
      originatorVersion: originator.version,
      selection: persisted,
      expiresAt,
    });
    return persisted;
  }

  async revokeOriginator(originator: GestaoOriginatorRef, now: Date): Promise<void> {
    await this.store.revokeGrantsForOriginator(originator.kind, originator.id, now);
    await this.store.revokeConsentsForOriginator(originator.kind, originator.id, now);
  }

  async offer(originator: GestaoOriginatorRef): Promise<readonly GestaoVinculoAuthorization[]> {
    const [grants, links] = await Promise.all([
      this.store.grantsForOriginator(originator.kind, originator.id, originator.version),
      this.store.listAccountLinks(originator.personaId),
    ]);
    return grantsToAuthorizations(grants, links);
  }

  async effective(query: GestaoEffectiveQuery): Promise<readonly GestaoVinculoAuthorization[]> {
    const token = await this.offer(query.originator);
    if (!query.oauthConsent) {
      return intersectGestaoAuthorization(token, null, query.now);
    }
    const consents = await this.store.consentsForOriginator(
      query.originator.kind,
      query.originator.id,
      query.originator.version,
    );
    const current = liveConsent(consents, query.now);
    if (!current) {
      return [];
    }
    const links = await this.store.listAccountLinks(query.originator.personaId);
    return intersectGestaoAuthorization(token, consentToAuthorizations(current, links), query.now);
  }

  async offerForIdentity(
    identity: ConsumerIdentity,
    _now: Date,
  ): Promise<readonly GestaoVinculoAuthorization[]> {
    return this.offer({
      kind: "persona_token",
      id: identity.tokenId,
      version: identity.tokenVersion,
      personaId: identity.personaId,
    });
  }

  async confirmForIdentity(
    identity: ConsumerIdentity,
    selected: unknown,
    now: Date,
  ): Promise<void> {
    await this.confirmConsent(
      {
        kind: "persona_token",
        id: identity.tokenId,
        version: identity.tokenVersion,
        personaId: identity.personaId,
      },
      selected ?? emptyGestaoConsent(),
      now,
    );
  }

  hubDelegationCeiling(
    administrative: readonly AdministrativePermission[],
  ): readonly GestaoAction[] {
    assertNoAccountManagementInAdministrative(administrative);
    return gestaoActionsFromAdministrative(administrative);
  }

  private requireEntries(
    entries: readonly GestaoVinculoGrantInput[],
    links: readonly GestaoAccountLink[],
    now: Date,
  ): readonly GestaoVinculoGrantInput[] {
    const seen = new Set<string>();
    const normalized = entries.map((entry) => normalizeGestaoGrantInput(entry));
    for (const entry of normalized) {
      if (seen.has(entry.accountLinkId)) {
        throw new PersonaV2Error(
          "INVALID_PLAN",
          "Entradas de gestão duplicadas ou conflitantes para o mesmo vínculo.",
        );
      }
      seen.add(entry.accountLinkId);
      const link = links.find((item) => item.id === entry.accountLinkId);
      if (link?.status !== "active") {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Vínculo de conta indisponível.");
      }
      if (entry.expiresAt && entry.expiresAt <= now) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Prazo de gestão já vencido.");
      }
    }
    return normalized;
  }

  private asAuthorizations(
    entries: readonly GestaoVinculoGrantInput[],
    links: readonly GestaoAccountLink[],
  ): readonly GestaoVinculoAuthorization[] {
    const byId = new Map(links.map((link) => [link.id, link]));
    return entries.map((entry) => {
      const link = byId.get(entry.accountLinkId);
      if (!link) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Vínculo de conta indisponível.");
      }
      return {
        accountLinkId: entry.accountLinkId,
        accountLinkVersion: entry.accountLinkVersion,
        hubOrigin: link.hubOrigin,
        hubClientId: link.hubClientId,
        actions: entry.actions,
        agentIds: entry.agentIds,
        newAgentIds: entry.newAgentIds,
        expiresAt: entry.expiresAt ?? null,
      };
    });
  }

  private consentAuthorizations(
    selection: GestaoConsentSelection,
    links: readonly GestaoAccountLink[],
  ): readonly GestaoVinculoAuthorization[] {
    const byId = new Map(
      links.filter((link) => link.status === "active").map((link) => [link.id, link]),
    );
    const seen = new Set<string>();
    const result: GestaoVinculoAuthorization[] = [];
    for (const entry of selection.entries) {
      if (seen.has(entry.accountLinkId)) {
        throw new PersonaV2Error(
          "INVALID_PLAN",
          "Entradas de gestão duplicadas ou conflitantes para o mesmo vínculo.",
        );
      }
      seen.add(entry.accountLinkId);
      const link = byId.get(entry.accountLinkId);
      if (!link) {
        continue;
      }
      result.push({
        accountLinkId: entry.accountLinkId,
        accountLinkVersion: link.version,
        hubOrigin: link.hubOrigin,
        hubClientId: link.hubClientId,
        actions: entry.actions,
        agentIds: entry.agentIds,
        newAgentIds: entry.newAgentIds,
        expiresAt: entry.expiresAt ? new Date(entry.expiresAt) : null,
      });
    }
    return result;
  }

  private contained(
    requested: readonly GestaoVinculoAuthorization[],
    ceiling: readonly GestaoVinculoAuthorization[],
  ): boolean {
    return gestaoPermissionsContainedBy(requested, ceiling);
  }
}
