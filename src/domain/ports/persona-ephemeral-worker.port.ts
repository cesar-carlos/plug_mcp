export interface EphemeralCleanupCounts {
  setups: number;
  oauthRecords: number;
  publicationPreviews: number;
  structurePreviews: number;
  physicalPreviews: number;
  knowledgeCurationPreviews: number;
  physicalCurationPreviews: number;
  reviewBindings: number;
  interactionTexts: number;
  attachments: number;
  gestaoPreviews: number;
  gestaoUserOauthRecords: number;
  outboxMetadata: number;
}

export const emptyEphemeralCleanupCounts = (): EphemeralCleanupCounts => ({
  setups: 0,
  oauthRecords: 0,
  publicationPreviews: 0,
  structurePreviews: 0,
  physicalPreviews: 0,
  knowledgeCurationPreviews: 0,
  physicalCurationPreviews: 0,
  reviewBindings: 0,
  interactionTexts: 0,
  attachments: 0,
  gestaoPreviews: 0,
  gestaoUserOauthRecords: 0,
  outboxMetadata: 0,
});

export interface PersonaEphemeralWorkerPort {
  claim(owner: string, now: Date, leaseUntil: Date): Promise<boolean>;
  process(owner: string, now: Date): Promise<EphemeralCleanupCounts>;
  release(owner: string): Promise<void>;
}
