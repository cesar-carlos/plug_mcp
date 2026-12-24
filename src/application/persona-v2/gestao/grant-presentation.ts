import type { H03ConsentimentoV1 } from "./h03-contract.js";
import type { ManagementGrantProofPresentation } from "./grant-service.js";

/**
 * T01/M06 send `selectedGrantIds` whenever a consent exists.
 * `[]` is zero power. Omitting the field is not the same as sending `[]`
 * (manual Bearer without OAuth consent).
 */
export const presentManagementGrant = (input: {
  readonly proof: string;
  readonly origin: string;
  readonly authorityVersion: number;
  readonly credentialsUpdatedAt: Date;
  readonly personaId: string | null;
  readonly consent: H03ConsentimentoV1 | null;
}): ManagementGrantProofPresentation => {
  const base: ManagementGrantProofPresentation = {
    proof: input.proof,
    origin: input.origin,
    authorityVersion: input.authorityVersion,
    credentialsUpdatedAt: input.credentialsUpdatedAt,
    personaId: input.personaId,
  };
  if (input.consent === null) {
    return base;
  }
  return {
    ...base,
    selectedGrantIds: [...input.consent.selectedGrantIds],
  };
};

export const consentGrantsZero = (consent: H03ConsentimentoV1 | null): boolean =>
  consent !== null && consent.selectedGrantIds.length === 0;
