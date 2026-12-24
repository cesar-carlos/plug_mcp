import { createHash, randomUUID } from "node:crypto";
import { GestaoOAuth } from "../../src/application/persona-v2/gestao-oauth.js";
import { GestaoTokens } from "../../src/application/persona-v2/gestao-tokens.js";
import { gestaoOAuthPolicy } from "../../src/application/persona-v2/gestao-catalog.js";
import { MemoryGestaoCredentialRepository } from "../../src/infrastructure/persistence/memory/memory-gestao-user.js";
import { NodeCryptoAdapter } from "../../src/infrastructure/crypto/node-crypto.adapter.js";
import type { GestaoAuthoritySnapshot } from "../../src/domain/ports/gestao-credential.port.js";
import type { GestaoConsentSelectionV1 } from "../../src/domain/persona-v2/gestao-persistence.js";

export const gestaoOauthFixture = async () => {
  const crypto = new NodeCryptoAdapter("01".repeat(32));
  let now = Date.now();
  const repository = new MemoryGestaoCredentialRepository(() => new Date(now));
  const role = { active: true, admin: false };
  const authority = {
    current: async (): Promise<GestaoAuthoritySnapshot> => ({ ...role }),
  };
  const origin = "https://gestao.fixture.test";
  const clientId = "https://client.fixture.test/gestao.json";
  const redirectUri = "https://client.fixture.test/gestao-callback";
  const policy = gestaoOAuthPolicy(origin, { [clientId]: [redirectUri] });
  const challenge = (value: string): string =>
    createHash("sha256").update(value).digest("base64url");
  const tokens = new GestaoTokens(repository, crypto, authority, () => new Date(now));
  const oauth = new GestaoOAuth(
    repository,
    crypto,
    { validate: async () => undefined },
    policy,
    challenge,
    authority,
    () => now,
  );
  const session = {
    userId: randomUUID(),
    hubOrigin: "https://hub.fixture.test",
    hubUserId: randomUUID(),
    admin: false,
    expiresAt: new Date(now + 15 * 60_000),
  };
  const verifier = "v".repeat(43);
  const authorization = (overrides: Record<string, string> = {}) => ({
    client_id: clientId,
    redirect_uri: redirectUri,
    resource: policy.resource,
    scope: "se7e:gestao",
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: challenge(verifier),
    state: "client-state",
    ...overrides,
  });
  const issue = async (selection: Partial<GestaoConsentSelectionV1> = {}) => {
    const issued = await tokens.issue(session, {
      name: "Token administrativo",
      expiresAt: new Date(now + 86_400_000),
      actions: selection.actions ?? ["listar_meus_agentes", "listar_solicitacoes_recebidas"],
      agentIds: selection.agentIds ?? [],
    });
    return issued;
  };
  const flow = async (
    bearer: string,
    selected?: GestaoConsentSelectionV1 | null,
  ): Promise<{ code: string; location: string }> => {
    const start = await oauth.begin(authorization());
    const review = await oauth.authenticate(start.id, start.nonce, start.csrf, bearer);
    const location = await oauth.consent(
      start.id,
      start.nonce,
      review.csrf,
      selected === undefined
        ? {
            accountLinkIds: [],
            actions: review.selection.actions,
            agentIds: review.selection.agentIds,
          }
        : selected,
    );
    const code = new URL(location).searchParams.get("code") ?? "";
    return { code, location };
  };
  return {
    crypto,
    repository,
    tokens,
    oauth,
    policy,
    session,
    role,
    origin,
    clientId,
    redirectUri,
    verifier,
    challenge,
    authorization,
    issue,
    flow,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
      session.expiresAt = new Date(now + 15 * 60_000);
    },
    deactivate: () => {
      role.active = false;
    },
  };
};
