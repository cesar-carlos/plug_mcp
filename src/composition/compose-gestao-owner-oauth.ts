import { createHash } from "node:crypto";
import type { CryptoPort } from "../domain/ports/crypto.port.js";
import type { GestaoCredentialRepositoryPort } from "../domain/ports/gestao-credential.port.js";
import type { PersonaOAuthClient } from "../domain/ports/persona-oauth.port.js";
import { CimdClient } from "../infrastructure/oauth/cimd-client.js";
import type { OwnerReadTokens } from "../application/persona-v2/gestao-owner-read-tokens.js";
import { GestaoOAuth } from "../application/persona-v2/gestao-oauth.js";
import { gestaoOAuthPolicy } from "../application/persona-v2/gestao-catalog.js";

export function createOwnerOAuth(input: {
  repository: GestaoCredentialRepositoryPort;
  crypto: CryptoPort;
  ownerReads: Pick<OwnerReadTokens, "verifyOwner" | "canPrepare" | "canPrepareClients">;
  clients: Readonly<Record<string, readonly string[]>>;
  hubOrigin: string;
  publicBaseUrl: string;
  now: () => Date;
  client?: PersonaOAuthClient;
}): GestaoOAuth {
  return new GestaoOAuth(
    input.repository,
    input.crypto,
    input.client ?? new CimdClient(input.clients),
    gestaoOAuthPolicy(input.publicBaseUrl, input.clients),
    (verifier) => createHash("sha256").update(verifier).digest("base64url"),
    {
      hubOrigin: input.hubOrigin,
      canPrepare: input.ownerReads.canPrepare,
      canPrepareClients: input.ownerReads.canPrepareClients,
      verifyOwner: (id, version, userId, selection) =>
        input.ownerReads.verifyOwner(id, version, userId, selection),
    },
    () => input.now().getTime(),
  );
}
