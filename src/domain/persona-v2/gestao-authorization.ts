import { PersonaV2Error } from "./model.js";
import type { AdministrativePermission } from "./model.js";
import {
  decodeGestaoActions,
  encodeGestaoActions,
  gestaoActionSchema,
  type GestaoAccountLink,
  type GestaoAction,
  type GestaoConsent,
  type GestaoConsentEntry,
  type GestaoConsentSelection,
  type GestaoNewAgentIds,
  type GestaoTokenGrant,
} from "./gestao-persistence.js";

export interface GestaoVinculoAuthorization {
  readonly accountLinkId: string;
  readonly accountLinkVersion: number;
  readonly hubOrigin: string;
  readonly hubClientId: string;
  readonly actions: readonly GestaoAction[];
  readonly agentIds: readonly string[];
  readonly newAgentIds: GestaoNewAgentIds;
  readonly expiresAt: Date | null;
}

export interface GestaoVinculoGrantInput {
  readonly accountLinkId: string;
  readonly accountLinkVersion: number;
  readonly actions: readonly GestaoAction[];
  readonly agentIds: readonly string[];
  readonly newAgentIds: GestaoNewAgentIds;
  readonly expiresAt?: Date | null;
}

const unique = <T>(values: readonly T[]): readonly T[] => [...new Set(values)];

const containsAll = <T>(allowed: readonly T[], requested: readonly T[]): boolean =>
  requested.every((item) => allowed.includes(item));

export const minGestaoExpiry = (left: Date | null, right: Date | null): Date | null => {
  if (left === null) {
    return right;
  }
  if (right === null) {
    return left;
  }
  return left.getTime() <= right.getTime() ? left : right;
};

const isLive = (expiresAt: Date | null, now: Date): boolean =>
  expiresAt === null || expiresAt.getTime() > now.getTime();

const byLinkId = (
  entries: readonly GestaoVinculoAuthorization[],
): Map<string, GestaoVinculoAuthorization> => {
  const indexed = new Map<string, GestaoVinculoAuthorization>();
  for (const entry of entries) {
    if (indexed.has(entry.accountLinkId)) {
      throw new PersonaV2Error(
        "INVALID_PLAN",
        "Entradas de gestão duplicadas ou conflitantes para o mesmo vínculo.",
      );
    }
    indexed.set(entry.accountLinkId, entry);
  }
  return indexed;
};

export const emptyGestaoConsent = (): GestaoConsentSelection => ({ entries: [] });

export const normalizeGestaoGrantInput = (
  value: GestaoVinculoGrantInput,
): GestaoVinculoGrantInput => {
  const actions = unique(
    value.actions.filter((item) => gestaoActionSchema.safeParse(item).success),
  );
  return {
    accountLinkId: value.accountLinkId,
    accountLinkVersion: value.accountLinkVersion,
    actions,
    agentIds: unique(value.agentIds),
    newAgentIds: value.newAgentIds,
    expiresAt: value.expiresAt ?? null,
  };
};

export const grantToAuthorization = (
  grant: GestaoTokenGrant,
  link: GestaoAccountLink,
): GestaoVinculoAuthorization | null => {
  if (grant.revokedAt !== null || grant.accountLinkId !== link.id || link.status !== "active") {
    return null;
  }
  const decoded = decodeGestaoActions(grant.payload.actions);
  return {
    accountLinkId: link.id,
    accountLinkVersion: link.version,
    hubOrigin: link.hubOrigin,
    hubClientId: link.hubClientId,
    actions: decoded.actions,
    agentIds: unique(grant.payload.agentIds),
    newAgentIds: decoded.newAgentIds,
    expiresAt:
      grant.expiresAt ?? (grant.payload.expiresAt ? new Date(grant.payload.expiresAt) : null),
  };
};

export const consentEntryToAuthorization = (
  entry: GestaoConsentEntry,
  link: GestaoAccountLink,
  consentExpiresAt: Date | null,
): GestaoVinculoAuthorization | null => {
  if (entry.accountLinkId !== link.id || link.status !== "active") {
    return null;
  }
  return {
    accountLinkId: link.id,
    accountLinkVersion: link.version,
    hubOrigin: link.hubOrigin,
    hubClientId: link.hubClientId,
    actions: unique(entry.actions),
    agentIds: unique(entry.agentIds),
    newAgentIds: entry.newAgentIds,
    expiresAt: minGestaoExpiry(
      consentExpiresAt,
      entry.expiresAt ? new Date(entry.expiresAt) : null,
    ),
  };
};

export const grantsToAuthorizations = (
  grants: readonly GestaoTokenGrant[],
  links: readonly GestaoAccountLink[],
): readonly GestaoVinculoAuthorization[] => {
  const active = new Map(
    links.filter((link) => link.status === "active").map((link) => [link.id, link]),
  );
  const result: GestaoVinculoAuthorization[] = [];
  for (const grant of grants) {
    if (grant.revokedAt !== null || grant.accountLinkId == null) {
      continue;
    }
    const link = active.get(grant.accountLinkId);
    if (!link) {
      continue;
    }
    const entry = grantToAuthorization(grant, link);
    if (entry) {
      result.push(entry);
    }
  }
  return result;
};

export const consentToAuthorizations = (
  consent: GestaoConsent | null,
  links: readonly GestaoAccountLink[],
): readonly GestaoVinculoAuthorization[] => {
  if (consent?.revokedAt !== null) {
    return [];
  }
  const active = new Map(
    links.filter((link) => link.status === "active").map((link) => [link.id, link]),
  );
  const result: GestaoVinculoAuthorization[] = [];
  for (const entry of consent.selection.entries) {
    const link = active.get(entry.accountLinkId);
    if (!link) {
      continue;
    }
    const mapped = consentEntryToAuthorization(entry, link, consent.expiresAt);
    if (mapped) {
      result.push(mapped);
    }
  }
  return result;
};

const intersectPair = (
  token: GestaoVinculoAuthorization,
  consent: GestaoVinculoAuthorization,
  now: Date,
): GestaoVinculoAuthorization | null => {
  if (
    !isLive(token.expiresAt, now) ||
    consent.accountLinkId !== token.accountLinkId ||
    !isLive(consent.expiresAt, now)
  ) {
    return null;
  }
  const actions = token.actions.filter((action) => consent.actions.includes(action));
  const agentIds = token.agentIds.filter((id) => consent.agentIds.includes(id));
  const newAgentIds: GestaoNewAgentIds =
    token.newAgentIds === "allowed" && consent.newAgentIds === "allowed" ? "allowed" : "none";
  const expiresAt = minGestaoExpiry(token.expiresAt, consent.expiresAt);
  if (actions.length === 0 && newAgentIds === "none") {
    return null;
  }
  return {
    accountLinkId: token.accountLinkId,
    accountLinkVersion: token.accountLinkVersion,
    hubOrigin: token.hubOrigin,
    hubClientId: token.hubClientId,
    actions,
    agentIds,
    newAgentIds,
    expiresAt,
  };
};

/**
 * Interseção por vínculo: conta, ação, agentes, modo de IDs novos e prazo.
 * Consentimento `null` = Bearer sem OAuth (token ∩ vínculos). `[]` = OAuth sem seleção (zero).
 * Nunca combina a conta de uma entrada com ação/agente de outra.
 */
export const intersectGestaoAuthorization = (
  token: readonly GestaoVinculoAuthorization[],
  consent: readonly GestaoVinculoAuthorization[] | null,
  now: Date,
): readonly GestaoVinculoAuthorization[] => {
  const tokenByLink = byLinkId(token);
  if (consent === null) {
    return [...tokenByLink.values()].filter((entry) => isLive(entry.expiresAt, now));
  }
  const consentByLink = byLinkId(consent);
  const result: GestaoVinculoAuthorization[] = [];
  for (const [linkId, grant] of tokenByLink) {
    const selected = consentByLink.get(linkId);
    if (selected === undefined) {
      continue;
    }
    const next = intersectPair(grant, selected, now);
    if (next) {
      result.push(next);
    }
  }
  return result;
};

export const gestaoPermissionsContainedBy = (
  requested: readonly GestaoVinculoAuthorization[],
  ceiling: readonly GestaoVinculoAuthorization[],
): boolean => {
  const upper = byLinkId(ceiling);
  try {
    byLinkId(requested);
  } catch {
    return false;
  }
  return requested.every((entry) => {
    const allowed = upper.get(entry.accountLinkId);
    if (!allowed) {
      return false;
    }
    return (
      containsAll(allowed.actions, entry.actions) &&
      containsAll(allowed.agentIds, entry.agentIds) &&
      (entry.newAgentIds === "none" || allowed.newAgentIds === "allowed") &&
      (allowed.expiresAt === null ||
        (entry.expiresAt !== null && entry.expiresAt.getTime() <= allowed.expiresAt.getTime()))
    );
  });
};

export const assertGestaoDelegation = (
  requested: readonly GestaoVinculoAuthorization[],
  requestedDelegation: readonly GestaoVinculoAuthorization[],
  issuer: readonly GestaoVinculoAuthorization[],
): void => {
  if (
    !gestaoPermissionsContainedBy(requested, issuer) ||
    !gestaoPermissionsContainedBy(requestedDelegation, requested) ||
    !gestaoPermissionsContainedBy(requestedDelegation, issuer)
  ) {
    throw new PersonaV2Error(
      "AUTHORIZATION_DENIED",
      "Concessão de gestão excede os limites de delegação.",
    );
  }
};

/** H061: teto de persona-delegations nunca concede gestão de conta. gerenciar_tokens tampouco. */
export const gestaoActionsFromAdministrative = (
  _administrative: readonly AdministrativePermission[],
): readonly GestaoAction[] => [];

export const assertNoAccountManagementInAdministrative = (
  administrative: readonly AdministrativePermission[],
): void => {
  if (gestaoActionsFromAdministrative(administrative).length > 0) {
    throw new PersonaV2Error(
      "AUTHORIZATION_DENIED",
      "Delegação da persona não concede gestão de conta.",
    );
  }
};

export const encodeGrantActions = (
  actions: readonly GestaoAction[],
  newAgentIds: GestaoNewAgentIds,
): readonly string[] => encodeGestaoActions(actions, newAgentIds);

export const authorizationToGrantInput = (
  entry: GestaoVinculoAuthorization,
): GestaoVinculoGrantInput => ({
  accountLinkId: entry.accountLinkId,
  accountLinkVersion: entry.accountLinkVersion,
  actions: entry.actions,
  agentIds: entry.agentIds,
  newAgentIds: entry.newAgentIds,
  expiresAt: entry.expiresAt,
});

export const entryHasPower = (entry: GestaoVinculoAuthorization): boolean =>
  entry.actions.length > 0 || entry.newAgentIds === "allowed";
