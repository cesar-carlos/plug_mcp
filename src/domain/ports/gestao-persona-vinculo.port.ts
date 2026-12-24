import type {
  GestaoAccountLink,
  GestaoAccountLinkStatus,
  GestaoConsent,
  GestaoConsentSelection,
  GestaoOriginatorKind,
  GestaoProfile,
  GestaoTokenGrant,
  GestaoTokenGrantPayload,
} from "../persona-v2/gestao-persistence.js";

/**
 * Porta de M05: vínculos versionados, concessões e consentimento da persona.
 * UNIQUE de vínculo ativo (persona, hub, client) não está em 0059 — enforce na aplicação.
 * `revokeConsentsForAccountLink` completa o unlink: M01 só revoga grants.
 */
export interface GestaoPersonaVinculoStore {
  saveAccountLink(value: {
    id: string;
    personaId: string;
    hubOrigin: string;
    hubClientId: string;
    version: number;
    status?: GestaoAccountLinkStatus;
  }): Promise<GestaoAccountLink>;
  unlinkAccount(
    personaId: string,
    linkId: string,
    expectedVersion: number,
    now: Date,
  ): Promise<void>;
  listAccountLinks(personaId: string): Promise<readonly GestaoAccountLink[]>;
  saveGrant(value: {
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
  }): Promise<GestaoTokenGrant>;
  grant(id: string): Promise<GestaoTokenGrant | null>;
  grantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    originatorVersion: number,
  ): Promise<readonly GestaoTokenGrant[]>;
  grantsForAccountLink(accountLinkId: string): Promise<readonly GestaoTokenGrant[]>;
  revokePersonaGrant?(personaId: string, tokenId: string, id: string, now: Date): Promise<void>;
  revokeGrantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number>;
  saveConsent(value: {
    id: string;
    profile: GestaoProfile;
    originatorKind: GestaoOriginatorKind;
    originatorId: string;
    originatorVersion: number;
    selection: GestaoConsentSelection;
    expiresAt: Date | null;
  }): Promise<GestaoConsent>;
  consent(id: string): Promise<GestaoConsent | null>;
  consentsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    originatorVersion: number,
  ): Promise<readonly GestaoConsent[]>;
  revokeConsentsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number>;
  /** Remove the account from consent entries; revokes the row when none remain. */
  revokeConsentsForAccountLink(accountLinkId: string, now: Date): Promise<number>;
}
