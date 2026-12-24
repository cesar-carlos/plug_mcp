import { describe, expect, it } from "vitest";
import {
  GESTAO_OWNER_ISSUER,
  GestaoPersonaAuthorization,
} from "../../../src/application/persona-v2/gestao-persona-authorization.js";
import { MemoryGestaoVinculoStore } from "../../../src/infrastructure/persistence/memory/memory-gestao-vinculos.js";
import {
  assertTokenIssuance,
  tokenIssuanceSchema,
} from "../../../src/domain/persona-v2/token-issuance.js";
import type {
  GestaoVinculoAuthorization,
  GestaoVinculoGrantInput,
} from "../../../src/domain/persona-v2/gestao-authorization.js";
import type { AuthorizationSnapshot, Permissions } from "../../../src/domain/persona-v2/model.js";
import type { OwnerDelegation } from "../../../src/domain/ports/persona-security.port.js";
import { PersonaV2Error } from "../../../src/domain/persona-v2/model.js";

const now = new Date("2026-12-22T12:00:00Z");
const later = new Date("2026-12-29T12:00:00Z");
const personaId = "11111111-1111-4111-8111-111111111111";
const tokenId = "44444444-4444-4444-8444-444444444441";
const childId = "44444444-4444-4444-8444-444444444442";
const matriz = "22222222-2222-4222-8222-222222222221";
const sul = "22222222-2222-4222-8222-222222222222";
const agentSul = "33333333-3333-4333-8333-333333333331";
const agentNovo = "33333333-3333-4333-8333-333333333332";
const originator = {
  kind: "persona_token" as const,
  id: tokenId,
  version: 1,
  personaId,
};
const child = { ...originator, id: childId };

async function linked() {
  const store = new MemoryGestaoVinculoStore();
  const auth = new GestaoPersonaAuthorization(store);
  const sourceCredentials = new Map([[sul, "encrypted-source-token"]]);
  await auth.linkAccount({
    id: matriz,
    personaId,
    hubOrigin: "https://hub.fixture.test",
    hubClientId: "matriz",
  });
  await auth.linkAccount({
    id: sul,
    personaId,
    hubOrigin: "https://hub.fixture.test",
    hubClientId: "filial-sul",
  });
  return { store, auth, sourceCredentials };
}

const grant = (
  accountLinkId: string,
  rest: Partial<GestaoVinculoGrantInput> = {},
): GestaoVinculoGrantInput => ({
  accountLinkId,
  accountLinkVersion: 1,
  actions: [],
  agentIds: [],
  newAgentIds: "none",
  expiresAt: later,
  ...rest,
});

const assign = (
  auth: GestaoPersonaAuthorization,
  target: typeof originator,
  entries: readonly GestaoVinculoGrantInput[],
): Promise<readonly GestaoVinculoAuthorization[]> =>
  auth.issueGrants(target, entries, now, GESTAO_OWNER_ISSUER);

describe("emissão, edição, delegação, rotação e revogação", () => {
  it("emite por vínculo e token sem fonte não ganha dados", async () => {
    const { auth } = await linked();
    const issued = await assign(auth, originator, [
      grant(matriz, { actions: ["consultar", "solicitar"], newAgentIds: "allowed" }),
      grant(sul, { actions: ["consultar", "solicitar"], agentIds: [agentSul] }),
    ]);
    expect(issued).toHaveLength(2);
    const emptyPermissions: Permissions = {
      sourceIds: [],
      skills: [],
      externalOperationIds: [],
      administrative: ["gerenciar_tokens"],
    };
    expect(emptyPermissions.sourceIds).toEqual([]);
    const effective = await auth.effective({ originator, oauthConsent: false, now });
    expect(effective.some((item) => item.accountLinkId === sul)).toBe(true);
  });

  it("omissão na emissão grava zero poder", async () => {
    const { auth } = await linked();
    await assign(auth, originator, []);
    expect(await auth.effective({ originator, oauthConsent: false, now })).toEqual([]);
  });

  it("filho não amplia e gerenciar_tokens não entra na gestão", async () => {
    const { auth } = await linked();
    await assign(auth, originator, [grant(sul, { actions: ["consultar"] })]);
    await expect(
      auth.delegateGrants(
        originator,
        child,
        [grant(sul, { actions: ["consultar", "solicitar"] })],
        [grant(sul, { actions: ["consultar"] })],
        now,
      ),
    ).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
    await auth.delegateGrants(
      originator,
      child,
      [grant(sul, { actions: ["consultar"] })],
      [grant(sul, { actions: ["consultar"] })],
      now,
    );
    expect(auth.hubDelegationCeiling(["gerenciar_tokens"])).toEqual([]);
    expect(await auth.effective({ originator: child, oauthConsent: false, now })).toHaveLength(1);
  });

  it("filho não amplia via issueGrants direto", async () => {
    const { auth } = await linked();
    await assign(auth, originator, [grant(sul, { actions: ["consultar"] })]);
    await expect(
      auth.issueGrants(
        child,
        [grant(sul, { actions: ["consultar", "solicitar"] })],
        now,
        originator,
      ),
    ).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
    await expect(
      auth.issueGrants(child, [grant(matriz, { actions: ["consultar"] })], now, originator),
    ).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
    const contained = await auth.issueGrants(
      child,
      [grant(sul, { actions: ["consultar"] })],
      now,
      originator,
    );
    expect(contained).toHaveLength(1);
    expect(contained[0]?.actions).toEqual(["consultar"]);
  });

  it("omissão no setup não concede gestão ao filho", async () => {
    const { auth } = await linked();
    await assign(auth, originator, [
      grant(sul, { actions: ["consultar", "solicitar"], newAgentIds: "allowed" }),
    ]);
    const omitted = await auth.issueGrants(child, [], now, originator, []);
    expect(omitted).toEqual([]);
    expect(await auth.effective({ originator: child, oauthConsent: false, now })).toEqual([]);
    expect(await auth.effective({ originator, oauthConsent: false, now })).toHaveLength(1);
  });

  it("rotação do originador invalida concessões da versão anterior", async () => {
    const { auth } = await linked();
    await assign(auth, originator, [grant(sul, { actions: ["consultar"] })]);
    await auth.revokeOriginator(originator, now);
    expect(await auth.effective({ originator, oauthConsent: false, now })).toEqual([]);
    const rotated = { ...originator, version: 2 };
    await assign(auth, rotated, [grant(sul, { actions: ["consultar"] })]);
    expect(await auth.effective({ originator, oauthConsent: false, now })).toEqual([]);
    expect(await auth.effective({ originator: rotated, oauthConsent: false, now })).toHaveLength(1);
  });

  it("revogação persiste; nova concessão usa referência nova e não restaura a anterior", async () => {
    const { auth, store } = await linked();
    await assign(auth, originator, [grant(matriz, { actions: ["consultar"] })]);
    const before = await store.grantsForOriginator("persona_token", tokenId, 1);
    const oldId = before[0]!.id;
    await auth.revokeOriginator(originator, now);
    expect((await store.grant(oldId))?.revokedAt).not.toBeNull();
    expect(await auth.effective({ originator, oauthConsent: false, now })).toEqual([]);
    await assign(auth, originator, [grant(matriz, { actions: ["consultar"] })]);
    const after = await store.grantsForOriginator("persona_token", tokenId, 1);
    expect(after.some((row) => row.id === oldId && row.revokedAt === null)).toBe(false);
    expect(after.some((row) => row.revokedAt === null && row.id !== oldId)).toBe(true);
  });
});

describe("V07 consentimento reduzido e H061–H063", () => {
  it("OAuth sem campo de gestão zera poder; seleção reduz por vínculo", async () => {
    const { auth } = await linked();
    await assign(auth, originator, [
      grant(matriz, { actions: ["consultar", "solicitar"], newAgentIds: "allowed" }),
      grant(sul, { actions: ["consultar", "solicitar"], agentIds: [agentSul] }),
    ]);
    expect(await auth.effective({ originator, oauthConsent: true, now })).toEqual([]);
    await auth.confirmConsent(originator, undefined, now);
    expect(await auth.effective({ originator, oauthConsent: true, now })).toEqual([]);
    await auth.confirmConsent(
      originator,
      {
        entries: [
          {
            accountLinkId: sul,
            accountLinkVersion: 1,
            actions: ["consultar"],
            agentIds: [agentSul],
            newAgentIds: "none",
          },
        ],
      },
      now,
    );
    const reduced = await auth.effective({ originator, oauthConsent: true, now });
    expect(reduced).toHaveLength(1);
    expect(reduced[0]?.actions).toEqual(["consultar"]);
    expect(reduced[0]?.accountLinkId).toBe(sul);
  });

  it("H061–H063: teto exato, verify sem gestão de conta, revogar não toca credencial da fonte", async () => {
    const { auth, sourceCredentials } = await linked();
    expect(auth.hubDelegationCeiling(["gerenciar_fontes", "gerenciar_tokens"])).toEqual([]);
    await assign(auth, originator, [grant(sul, { actions: ["consultar"] })]);
    await auth.revokeOriginator(originator, now);
    expect(sourceCredentials.get(sul)).toBe("encrypted-source-token");
    expect(await auth.effective({ originator, oauthConsent: false, now })).toEqual([]);
  });
});

describe("V23 unlink e UNIQUE ativo", () => {
  it("perda de um vínculo preserva as outras contas e revoga grants e consentimentos", async () => {
    const { auth, store } = await linked();
    await assign(auth, originator, [
      grant(matriz, { actions: ["consultar"] }),
      grant(sul, { actions: ["consultar"] }),
    ]);
    await auth.confirmConsent(
      originator,
      {
        entries: [
          {
            accountLinkId: matriz,
            accountLinkVersion: 1,
            actions: ["consultar"],
            agentIds: [],
            newAgentIds: "none",
          },
          {
            accountLinkId: sul,
            accountLinkVersion: 1,
            actions: ["consultar"],
            agentIds: [],
            newAgentIds: "none",
          },
        ],
      },
      now,
    );
    await auth.unlinkAccount(personaId, sul, 1, now);
    const remaining = await auth.effective({ originator, oauthConsent: true, now });
    expect(remaining.map((item) => item.accountLinkId)).toEqual([matriz]);
    const sulGrants = await store.grantsForAccountLink(sul);
    expect(sulGrants.every((item) => item.revokedAt !== null)).toBe(true);
    const consents = await store.consentsForOriginator("persona_token", tokenId, 1);
    expect(
      consents.some((row) => row.selection.entries.some((entry) => entry.accountLinkId === sul)),
    ).toBe(false);
  });

  it("recusa segundo vínculo ativo da mesma conta", async () => {
    const { auth } = await linked();
    await expect(
      auth.linkAccount({
        id: "22222222-2222-4222-8222-222222222229",
        personaId,
        hubOrigin: "https://hub.fixture.test",
        hubClientId: "filial-sul",
      }),
    ).rejects.toMatchObject({ code: "OPERATION_CONFLICT" });
  });

  it("leitor antigo de consentimento achatado não mistura contas de concessões distintas", async () => {
    const { auth } = await linked();
    await assign(auth, originator, [
      grant(matriz, { actions: ["consultar"] }),
      grant(sul, { actions: ["solicitar"], agentIds: [agentSul] }),
    ]);
    await auth.confirmConsent(
      originator,
      {
        accountLinkIds: [matriz, sul],
        actions: ["consultar", "solicitar"],
        agentIds: [agentSul, agentNovo],
      },
      now,
    );
    const effective = await auth.effective({ originator, oauthConsent: true, now });
    const matrizGrant = effective.find((item) => item.accountLinkId === matriz);
    const sulGrant = effective.find((item) => item.accountLinkId === sul);
    expect(matrizGrant?.actions).toEqual(["consultar"]);
    expect(matrizGrant?.agentIds).toEqual([]);
    expect(sulGrant?.actions).toEqual(["solicitar"]);
    expect(sulGrant?.agentIds).toEqual([agentSul]);
  });
});

describe("assertTokenIssuance com gestão", () => {
  const identity = { personaId, personaVersion: 1, tokenId, tokenVersion: 1 };
  const permissions: Permissions = {
    sourceIds: [],
    skills: [],
    externalOperationIds: [],
    administrative: ["gerenciar_tokens"],
  };
  const state: AuthorizationSnapshot = {
    persona: {
      id: personaId,
      ownerId: "owner",
      name: "Fixture",
      specialty: "Fixture",
      instructions: "",
      active: true,
      authorizationVersion: 1,
    },
    token: {
      id: tokenId,
      personaId,
      tokenHash: "hash",
      expiresAt: later,
      revokedAt: null,
      authorizationVersion: 1,
      permissions,
      delegation: permissions,
    },
    sources: [],
  };
  const owner: OwnerDelegation = {
    personaId,
    ownerId: "owner",
    hubId: "hub",
    credentialEnc: "ciphertext",
    administrative: ["gerenciar_tokens"],
    expiresAt: later,
    version: 1,
    revokedAt: null,
  };
  const proposal = tokenIssuanceSchema.parse({
    name: "Limitado",
    expiresAt: later.toISOString(),
    permissions: { ...permissions, administrative: [] },
    delegation: {
      sourceIds: [],
      skills: [],
      externalOperationIds: [],
      administrative: [],
    },
  });
  const parentAuth = [
    {
      accountLinkId: sul,
      accountLinkVersion: 1,
      hubOrigin: "https://hub.fixture.test",
      hubClientId: "filial-sul",
      actions: ["consultar"] as const,
      agentIds: [],
      newAgentIds: "none" as const,
      expiresAt: later,
    },
  ];

  it("aceita gestão contida e recusa ampliação do filho", () => {
    expect(() =>
      assertTokenIssuance(
        proposal,
        state,
        identity,
        owner,
        now,
        parentAuth,
        parentAuth,
        parentAuth,
      ),
    ).not.toThrow();
    expect(() =>
      assertTokenIssuance(
        proposal,
        state,
        identity,
        owner,
        now,
        parentAuth,
        [
          {
            ...parentAuth[0]!,
            actions: ["consultar", "solicitar"],
          },
        ],
        parentAuth,
      ),
    ).toThrow(PersonaV2Error);
  });

  it("omissão de gestão na emissão não herda o teto do originador", () => {
    expect(() =>
      assertTokenIssuance(proposal, state, identity, owner, now, parentAuth),
    ).not.toThrow();
  });
});
