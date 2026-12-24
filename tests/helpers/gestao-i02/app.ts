import { GestaoOwnerReads } from "../../../src/infrastructure/plug-server/gestao-owner-reads.js";
import { createGestaoI01App } from "../../../src/composition/compose-gestao-i01.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { MemoryAdministrativeSessions } from "../../../src/infrastructure/persistence/persona-v2/admin-sessions.js";
import { MemoryGestaoSessions } from "../../../src/infrastructure/persistence/persona-v2/gestao-sessions.js";
import { MemoryGestaoFonteStore } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-fonte.js";
import { HubGestaoAccessCycleAdapter } from "../../../src/infrastructure/plug-server/gestao-access-cycle.adapter.js";
import { GestaoRestAdapter } from "../../../src/infrastructure/plug-server/gestao-rest.adapter.js";
import type {
  GestaoAuthenticationPort,
  GestaoHubProfile,
  GestaoHubTokens,
} from "../../../src/domain/ports/gestao-web.port.js";
import type { GestaoI01AccountStatus } from "../../../src/application/persona-v2/gestao-i01-sessions.js";
import type { GestaoAccessCyclePort } from "../../../src/domain/ports/gestao-access-cycle.port.js";
import type { Source } from "../../../src/domain/persona-v2/model.js";
import { sourceProof } from "../persona-v2-training.js";
import { SilentTestLogger } from "../silent-logger.js";
import { GESTAO_I01_PERSONA_ID } from "../gestao-i01/app.js";
import {
  GESTAO_I02_MCP_ORIGIN,
  GESTAO_I02_OAUTH_CLIENT_ID,
  GESTAO_I02_OAUTH_REDIRECT,
} from "./resources.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));

export { GESTAO_I01_PERSONA_ID };

export interface GestaoI02HubFixture {
  readonly password: string;
  readonly agentOwner: {
    readonly userId: string;
    readonly email: string;
    readonly accessToken: string;
  };
  readonly cadastroManager: {
    readonly userId: string;
    readonly email: string;
  };
  readonly matriz: {
    readonly clientId: string;
    readonly email: string;
    readonly accessToken: string;
  };
  readonly filialSul: {
    readonly clientId: string;
    readonly email: string;
    readonly accessToken: string;
  };
  readonly vendasOwnedId: string;
  readonly tetoAgentId: string;
}

export interface GestaoI02TokenBag {
  client: string;
  owner: string;
}

export const loadGestaoI02HubFixture = async (hubOrigin: string): Promise<GestaoI02HubFixture> => {
  const response = await fetch(new URL("/__i02/fixture", hubOrigin));
  if (!response.ok) {
    throw new Error(`Fixture I02 do hub indisponível (${response.status}).`);
  }
  return (await response.json()) as GestaoI02HubFixture;
};

const capturingHub = (
  rest: GestaoRestAdapter,
  bag: GestaoI02TokenBag,
): GestaoAuthenticationPort => ({
  hubOrigin: rest.hubOrigin,
  async login(
    profile: GestaoHubProfile,
    email: string,
    password: string,
  ): Promise<GestaoHubTokens> {
    const tokens = await rest.login(profile, email, password);
    if (profile === "gestao") {
      bag.owner = tokens.accessToken;
    } else {
      bag.client = tokens.accessToken;
    }
    return tokens;
  },
  refresh: (profile, refreshToken) => rest.refresh(profile, refreshToken),
  logout: (profile, refreshToken) => rest.logout(profile, refreshToken),
  profile: (profile, accessToken) => rest.profile(profile, accessToken),
});

export const createGestaoI02Fixture = (input: {
  readonly hubOrigin: string;
  readonly fixture: GestaoI02HubFixture;
}): {
  readonly runtime: ReturnType<typeof createGestaoI01App>;
  readonly bag: GestaoI02TokenBag;
  readonly cycle: GestaoAccessCyclePort;
} => {
  const bag: GestaoI02TokenBag = {
    client: input.fixture.filialSul.accessToken,
    owner: input.fixture.agentOwner.accessToken,
  };
  const rest = new GestaoRestAdapter(input.hubOrigin, new SilentTestLogger());
  const restCycle = new HubGestaoAccessCycleAdapter({
    hubOrigin: input.hubOrigin,
    accessToken: () => bag.client,
    viewerToken: () => bag.owner,
  });
  const cycle: GestaoAccessCyclePort = {
    forAccessToken: (access) => {
      const scoped = restCycle.forAccessToken(access);
      const list = scoped.listAgents.bind(scoped);
      scoped.listAgents = async (value) => withFixtureAgent(await list(value));
      return scoped;
    },
    readPair: (value) => restCycle.readPair(value),
    decide: (value) => restCycle.decide(value),
    readAttempt: (value) => restCycle.readAttempt(value),
    readPublicReview: (value) => restCycle.readPublicReview(value),
    readPublicStatus: (value) => restCycle.readPublicStatus(value),
    approveByPublicToken: (token, attemptId, proof) =>
      restCycle.approveByPublicToken(token, attemptId, proof),
    rejectByPublicToken: (token, attemptId, proof) =>
      restCycle.rejectByPublicToken(token, attemptId, proof),
    requestAccess: (clientId, agentIds) => restCycle.requestAccess(clientId, agentIds),
    listClientRequests: (value) => restCycle.listClientRequests(value),
    listOwnerRequests: (value) => restCycle.listOwnerRequests(value),
    listAgents: async (value) => withFixtureAgent(await restCycle.listAgents(value)),
  };
  function withFixtureAgent(
    listed: Awaited<ReturnType<GestaoAccessCyclePort["listAgents"]>>,
  ): typeof listed {
    if (listed.some((row) => row.agentId === input.fixture.vendasOwnedId)) {
      return listed;
    }
    return [
      ...listed,
      {
        agentId: input.fixture.vendasOwnedId,
        displayName: "Vendas",
        catalogActive: true,
        accessStatus: "none",
        connectedObserved: true,
      },
    ];
  }
  const statusByClient = new Map<string, GestaoI01AccountStatus>([
    [input.fixture.filialSul.clientId, "active"],
    [input.fixture.matriz.clientId, "active"],
  ]);
  const names = new Map<string, string>([
    [input.fixture.filialSul.clientId, "Filial Sul"],
    [input.fixture.matriz.clientId, "Matriz"],
    [input.fixture.agentOwner.userId, "Dono Agente"],
  ]);
  const persisted: Source[] = [];
  const runtime = createGestaoI01App({
    publicBaseUrl: GESTAO_I02_MCP_ORIGIN,
    crypto,
    hub: capturingHub(rest, bag),
    ownerReads: new GestaoOwnerReads(rest.hubOrigin),
    cycle,
    fonteStore: new MemoryGestaoFonteStore(persisted),
    sourceVerifier: {
      async verify(body) {
        const proof = sourceProof({ database: "vendas_sul_i02_test", dialect: "mssql" });
        return {
          database: proof.database,
          dialect: "mssql" as const,
          identityHash: proof.identityHash,
          verifiedAt: proof.verifiedAt,
          clientId: body.expectedClientId ?? input.fixture.filialSul.clientId,
          active: true,
        };
      },
    },
    clientSessions: new MemoryAdministrativeSessions(crypto),
    userSessions: new MemoryGestaoSessions(crypto),
    accountStatus: (clientId) => statusByClient.get(clientId) ?? "unknown",
    displayName: (id) => names.get(id) ?? id,
    loadPersona: async (personaId) =>
      personaId === GESTAO_I01_PERSONA_ID
        ? {
            id: personaId,
            ownerId: input.fixture.matriz.clientId,
            name: "Matriz",
            specialty: "SQL",
            instructions: "",
            active: true,
            authorizationVersion: 1,
          }
        : null,
    listPersonas: async (ownerClientId) =>
      ownerClientId === input.fixture.matriz.clientId
        ? [
            {
              id: GESTAO_I01_PERSONA_ID,
              ownerId: input.fixture.matriz.clientId,
              name: "Matriz",
              specialty: "SQL",
              instructions: "",
              active: true,
              authorizationVersion: 1,
            },
          ]
        : [],
    listSources: async () => persisted,
    oauthClients: { [GESTAO_I02_OAUTH_CLIENT_ID]: [GESTAO_I02_OAUTH_REDIRECT] },
  });
  return { runtime, bag, cycle };
};
