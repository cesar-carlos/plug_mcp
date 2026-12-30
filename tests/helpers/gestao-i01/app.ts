import { createGestaoI01App } from "../../../src/composition/compose-gestao-i01.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { MemoryAdministrativeSessions } from "../../../src/infrastructure/persistence/persona-v2/admin-sessions.js";
import { MemoryGestaoSessions } from "../../../src/infrastructure/persistence/persona-v2/gestao-sessions.js";
import { MemoryGestaoAccessCycle } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-access-cycle.js";
import { MemoryGestaoFonteStore } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-fonte.js";
import { HubGestaoAccessCycleAdapter } from "../../../src/infrastructure/plug-server/gestao-access-cycle.adapter.js";
import type {
  GestaoAuthenticationPort,
  GestaoHubTokens,
  GestaoIdentity,
} from "../../../src/domain/ports/gestao-web.port.js";
import type { GestaoAccessCyclePort } from "../../../src/domain/ports/gestao-access-cycle.port.js";
import type { Source } from "../../../src/domain/persona-v2/model.js";
import { PersonaV2Error } from "../../../src/domain/persona-v2/model.js";
import { sourceProof } from "../persona-v2-training.js";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
  listGestaoQ01Clients,
  listGestaoQ01Users,
} from "../gestao-q01/identities.js";

/** Q01 `GESTAO_Q01_PERSONA_MATRIZ_ID` is not a UUID; M04 routes parse `z.uuid()`. */
export const GESTAO_I01_PERSONA_ID = "11111111-1111-4111-8111-111111111001";
import { GESTAO_Q01_ORIGIN } from "../gestao-q01/resources.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));
const password = GESTAO_Q01_USERS.agentOwner.password;

export const GESTAO_I01_ORIGIN = GESTAO_Q01_ORIGIN;
export const GESTAO_I01_HOST_HEADERS = {
  Host: "127.0.0.1:5288",
  Origin: GESTAO_Q01_ORIGIN,
};

function identityHub(): GestaoAuthenticationPort {
  return {
    hubOrigin: "https://hub.gestao-i01.test",
    async login(profile, email, given) {
      if (given !== password) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Não foi possível entrar.");
      }
      if (profile === "gestao") {
        const user = listGestaoQ01Users().find((item) => item.email === email);
        if (!user) throw new PersonaV2Error("AUTHORIZATION_DENIED", "Não foi possível entrar.");
        return {
          accessToken: `gestao-access-${user.id}`,
          refreshToken: `gestao-refresh-${user.id}`,
        } satisfies GestaoHubTokens;
      }
      const client = listGestaoQ01Clients().find((item) => item.email === email);
      if (!client) throw new PersonaV2Error("AUTHORIZATION_DENIED", "Não foi possível entrar.");
      return {
        accessToken: `client-access-${client.id}`,
        refreshToken: `client-refresh-${client.id}`,
      };
    },
    async refresh() {
      return { outcome: "incomplete" };
    },
    async logout() {
      return "revoked";
    },
    async profile(profile, accessToken): Promise<GestaoIdentity> {
      if (profile === "gestao") {
        const user = listGestaoQ01Users().find((item) => accessToken.endsWith(item.id));
        if (!user) throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Identidade revogada.");
        return {
          kind: "gestao",
          userId: user.id,
          active: true,
          admin: user.role === "admin",
        };
      }
      const client = listGestaoQ01Clients().find((item) => accessToken.endsWith(item.id));
      if (!client) throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Identidade revogada.");
      return { kind: "client", clientId: client.id, active: true };
    },
  };
}

export function createGestaoI01Fixture(options?: {
  readonly cycle?: GestaoAccessCyclePort;
  readonly revokedAccess?: boolean;
}) {
  const clientSessions = new MemoryAdministrativeSessions(crypto);
  const userSessions = new MemoryGestaoSessions(crypto);
  const cycle = options?.cycle ?? new MemoryGestaoAccessCycle({ debounceMs: 60_000 });
  if (cycle instanceof MemoryGestaoAccessCycle) {
    cycle.seedAgent({
      clientId: GESTAO_Q01_CLIENTS.filialSul.id,
      agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
      ownerUserId: GESTAO_Q01_USERS.agentOwner.id,
      accountName: GESTAO_Q01_CLIENTS.filialSul.name,
      agentName: GESTAO_Q01_AGENTS.vendasOwned.name,
    });
    cycle.seedAgent({
      clientId: GESTAO_Q01_CLIENTS.matriz.id,
      agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
      ownerUserId: GESTAO_Q01_USERS.agentOwner.id,
      accountName: GESTAO_Q01_CLIENTS.matriz.name,
      agentName: GESTAO_Q01_AGENTS.vendasOwned.name,
    });
  }
  const persisted: Source[] = [];
  const fonteStore = new MemoryGestaoFonteStore(persisted);
  const statusByClient = new Map(
    listGestaoQ01Clients().map((item) => [item.id, item.status] as const),
  );
  const names = new Map<string, string>([
    ...listGestaoQ01Clients().map((item) => [item.id, item.name] as const),
    ...listGestaoQ01Users().map((item) => [item.id, item.displayName] as const),
  ]);
  const runtime = createGestaoI01App({
    publicBaseUrl: GESTAO_I01_ORIGIN,
    crypto,
    hub: identityHub(),
    cycle,
    fonteStore,
    sourceVerifier: {
      async verify(body) {
        if (options?.revokedAccess) {
          throw new PersonaV2Error("AUTHORIZATION_DENIED", "Acesso ao agente revogado.", {
            hint: "ACCESS_REVOKED",
          });
        }
        const proof = sourceProof({ database: "vendas_sul_q01_test", dialect: "mssql" });
        return {
          database: proof.database,
          dialect: "mssql" as const,
          identityHash: proof.identityHash,
          verifiedAt: proof.verifiedAt,
          clientId: body.expectedClientId ?? GESTAO_Q01_CLIENTS.filialSul.id,
          active: true,
        };
      },
    },
    clientSessions,
    userSessions,
    accountStatus: (clientId) => statusByClient.get(clientId) ?? "unknown",
    displayName: (id) => names.get(id) ?? id,
    loadPersona: async (personaId) =>
      personaId === GESTAO_I01_PERSONA_ID
        ? {
            id: personaId,
            ownerId: GESTAO_Q01_CLIENTS.matriz.id,
            name: "Matriz",
            specialty: "SQL",
            instructions: "",
            active: true,
            authorizationVersion: 1,
          }
        : null,
    listSources: async () => persisted,
  });
  return { runtime, cycle, fonteStore, persisted };
}

export const GESTAO_I01_REST_REQUEST_ID = "b1111111-1111-4111-8111-111111111401";

export function restCycleIgnoringAttemptId(ownerToken: string): HubGestaoAccessCycleAdapter {
  const pending = {
    id: GESTAO_I01_REST_REQUEST_ID,
    requestId: GESTAO_I01_REST_REQUEST_ID,
    agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
    clientId: GESTAO_Q01_CLIENTS.filialSul.id,
    status: "pending",
    revision: 1,
    roundId: GESTAO_I01_REST_REQUEST_ID,
    publicRef: GESTAO_I01_REST_REQUEST_ID,
    clientName: GESTAO_Q01_CLIENTS.filialSul.name,
    agentName: GESTAO_Q01_AGENTS.vendasOwned.name,
  };
  return new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.gestao-i01.test",
    accessToken: () => ownerToken,
    fetchImpl: async (url, init) => {
      const { pathname, searchParams } = new URL(String(url));
      const inbox = "/api/v1/me/client-access-requests";
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && pathname === inbox) {
        const requestId = searchParams.get("requestId");
        if (!requestId || searchParams.get("pageSize") !== "1") {
          return new Response(null, { status: 400 });
        }
        const requests = requestId === pending.id ? [pending] : [];
        return Response.json({
          requests,
          count: requests.length,
          total: requests.length,
          page: 1,
          pageSize: 1,
        });
      }
      if (
        method === "POST" &&
        (pathname === `${inbox}/${pending.id}/approve` ||
          pathname === `${inbox}/${pending.id}/reject`)
      ) {
        // O REST legado aceita a decisão sem persistir attemptId.
        return Response.json({ ok: true });
      }
      return new Response(null, { status: 404 });
    },
  });
}
