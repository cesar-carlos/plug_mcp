import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { ManagementGrantAccessService } from "../application/persona-v2/gestao/grant-access-service.js";
import type { AccessCyclePort } from "../application/persona-v2/gestao/grant-access-service.js";
import { ManagementGrantProjectionService } from "../application/persona-v2/gestao/grant-projection-service.js";
import {
  ManagementGrantService,
  type ManagementGrantIssueInput,
} from "../application/persona-v2/gestao/grant-service.js";
import { isJwtLike } from "../application/persona-v2/gestao/grant-proof.js";
import {
  hasApprovedAccessBinding,
  type IniciarCadastroFonteInput,
} from "../application/persona-v2/gestao/persona-tool-schemas.js";
import {
  GestaoPersonaTools,
  filterGrantedSources,
  type GestaoPersonaSession,
} from "../application/persona-v2/gestao/persona-tools.js";
import type { GestaoApprovedAccessLookup } from "../application/persona-v2/gestao/source-setup-binding.js";
import { validateApprovedAccessBinding } from "../application/persona-v2/gestao/source-setup-binding.js";
import type {
  GestaoSourceSetupStart,
  PersonaTemporarySetups,
} from "../application/persona-v2/setup.js";
import {
  IsolatedGestaoSourceSetups,
  type IsolatedGestaoSetupOwner,
} from "./compose-gestao-i01-setup.js";
import type {
  H03AccessPedido,
  H03ConsentimentoV1,
} from "../application/persona-v2/gestao/h03-contract.js";
import type { PersonaConsumerCatalog } from "../application/persona-v2/consumer-catalog.js";
import type { CryptoPort } from "../domain/ports/crypto.port.js";
import type { GestaoAccessCyclePort } from "../domain/ports/gestao-access-cycle.port.js";
import {
  PersonaV2Error,
  type ConsumerIdentity,
  type Persona,
  type Source,
} from "../domain/persona-v2/model.js";
import { createPersonaV2McpHandler } from "../infrastructure/mcp/persona-v2-http.js";
import type { GestaoPersonaMcpSurface } from "../infrastructure/mcp/persona-v2-gestao-tools.js";
import {
  MemoryGestaoGrantStore,
  MemoryGestaoPrincipalStore,
} from "../infrastructure/persistence/memory/memory-gestao-grants.js";

const GRANT_TTL_MS = 86_400_000;

export const isolatedGestaoMcpOrigins = (publicBaseUrl: string): ReadonlySet<string> =>
  new Set([new URL(publicBaseUrl).origin]);

/**
 * Isolated stand-in for hub `ClientAgentAccessRequestService`.
 * Not the H02 cycle: `decide` lives on GestaoAccessCyclePort, never here.
 */
export class GestaoI01AccessRequestService {
  constructor(private readonly cycle: GestaoAccessCyclePort) {}

  async requestAccess(
    clientId: string,
    agentIds: readonly string[],
  ): Promise<{
    readonly requested: readonly string[];
    readonly alreadyApproved: readonly string[];
    readonly reopened: readonly string[];
    readonly newRequests: readonly string[];
    readonly debounced: readonly string[];
  }> {
    const sets = await this.cycle.requestAccess(clientId, agentIds);
    return {
      requested: sets.requested,
      alreadyApproved: sets.alreadyApproved,
      reopened: sets.reopened,
      newRequests: sets.newRequests,
      debounced: sets.debounced,
    };
  }
}

export interface GestaoI01IssueGrantInput {
  readonly clientId: string;
  readonly personaId: string;
  readonly actions?: readonly string[];
  readonly agentIds?: readonly string[];
  /** `[]` is zero power. Omit the field (`"omit"`) to send a Bearer without OAuth consent. */
  readonly selectedGrantIds?: readonly string[] | "omit";
}

export interface GestaoI01IssuedGrant {
  readonly bearer: string;
  readonly proof: string;
  readonly grantId: string;
  readonly accountRef: string;
  readonly identity: ConsumerIdentity;
}

export interface GestaoI01PersonaHooks {
  readonly origins: ReadonlySet<string>;
  readonly grantService: ManagementGrantService;
  readonly tools: GestaoPersonaTools;
  readonly setups: IsolatedGestaoSourceSetups;
  readonly t01PersonaTools: () => void;
  issueClientGrant(input: GestaoI01IssueGrantInput): Promise<GestaoI01IssuedGrant>;
  bindCreatedSource(source: Source, granted: boolean): void;
}

export interface GestaoI01PersonaInput {
  readonly app: Express;
  readonly publicBaseUrl: string;
  readonly crypto: CryptoPort;
  readonly now: () => Date;
  readonly cycle: GestaoAccessCyclePort;
  readonly loadPersona: (personaId: string) => Promise<Persona | null>;
  readonly listSources: (personaId: string) => Promise<readonly Source[]>;
  readonly loginOwner: (email: string, password: string) => Promise<IsolatedGestaoSetupOwner>;
}

const mapPedidoEstado = (estado: string): H03AccessPedido["estado"] =>
  estado === "absent" ? "unknown" : estado;

/**
 * Isolated T01 wiring. Production compose never calls this.
 * Injects fixture MCP origins only; mounts persona `/mcp` with `gestaoPersona`.
 * T02 remains owner of `/mcp/gestao`.
 */
export function createGestaoI01PersonaHooks(input: GestaoI01PersonaInput): GestaoI01PersonaHooks {
  const origin = new URL(input.publicBaseUrl).origin;
  const origins = isolatedGestaoMcpOrigins(input.publicBaseUrl);
  const grants = new MemoryGestaoGrantStore();
  const principals = new MemoryGestaoPrincipalStore();
  const grantService = new ManagementGrantService(grants, principals, origins, input.now);
  const requestService = new GestaoI01AccessRequestService(input.cycle);
  const accountDirectory = new Map<string, string>();
  const tokens = new Map<
    string,
    { identity: ConsumerIdentity; session: GestaoPersonaSession; hash: string }
  >();
  const createdSources: Source[] = [];
  const grantedSourceIds = new Set<string>();
  const isolatedSetups = new IsolatedGestaoSourceSetups({
    crypto: input.crypto,
    now: input.now,
    origin,
    loginOwner: input.loginOwner,
    ownerClientId: async (personaId) => (await input.loadPersona(personaId))?.ownerId ?? null,
  });

  const accessCycle: AccessCyclePort = {
    requestAccess: (clientId, agentIds) => requestService.requestAccess(clientId, agentIds),
    async readPair({ clientId, agentId, viewer }) {
      const pedido = await input.cycle.readPair({ clientId, agentId, viewer });
      if (!pedido || pedido.requestId === "" || pedido.estado === "absent") {
        return null;
      }
      return {
        requestId: pedido.requestId,
        roundId: pedido.roundId,
        revision: pedido.revision,
        clientId: pedido.clientId,
        agentId: pedido.agentId,
        estado: mapPedidoEstado(pedido.estado),
      };
    },
  };
  const access = new ManagementGrantAccessService(grantService, accessCycle);
  const projection = new ManagementGrantProjectionService();
  const tools = new GestaoPersonaTools(grantService, access, projection, {
    async listAgents(clientId) {
      const rows = await input.cycle.listAgents({ clientId });
      return rows.map((row) => ({ agentId: row.agentId, name: row.displayName }));
    },
    async listAccessRequests(clientId) {
      const page = await input.cycle.listClientRequests({
        clientId,
        filters: { pageSize: 100 },
      });
      return page.items.map((item) => ({
        requestId: item.pedido.requestId,
        clientId: item.pedido.clientId,
        agentId: item.pedido.agentId,
        estado:
          item.pedido.estado === "absent" || item.pedido.estado === "unknown"
            ? "unknown"
            : item.pedido.estado,
        roundId: item.pedido.roundId,
        revision: item.pedido.revision,
      }));
    },
  });

  const resolveAccountRef = (accountRef: string): string | null =>
    accountDirectory.get(accountRef) ?? null;

  const approvedLookup: GestaoApprovedAccessLookup = {
    async readApproved({ requestId, accountRef, agentId }) {
      if (!requestId || !accountRef || !agentId) {
        return null;
      }
      const clientId = resolveAccountRef(accountRef);
      if (!clientId) {
        return null;
      }
      const pair = await accessCycle.readPair({
        clientId,
        agentId,
        viewer: "client",
      });
      if (pair?.requestId !== requestId) {
        return null;
      }
      return { ...pair, accountRef };
    },
  };

  const setups = {
    visible: isolatedSetups.visible.bind(isolatedSetups),
    async startSourceCreate(
      identity: ConsumerIdentity,
      body: IniciarCadastroFonteInput = {},
    ): Promise<GestaoSourceSetupStart> {
      if (!hasApprovedAccessBinding(body)) {
        return isolatedSetups.startSourceCreate(identity);
      }
      const bound = await validateApprovedAccessBinding(body, approvedLookup);
      return isolatedSetups.startSourceCreate(identity, bound);
    },
    inspectResult: isolatedSetups.inspectResult.bind(isolatedSetups),
    start: () => isolatedSetups.start(),
    startIntegration: () => isolatedSetups.startIntegration(),
  } as unknown as PersonaTemporarySetups;

  const catalog = {
    authenticate(bearer: string): Promise<ConsumerIdentity> {
      if (!bearer || isJwtLike(bearer)) {
        return Promise.reject(
          new PersonaV2Error("AUTHORIZATION_DENIED", "Token inválido.", {
            authorizationReason: "identity_invalid",
          }),
        );
      }
      const hash = input.crypto.sha256Hex(bearer);
      for (const row of tokens.values()) {
        if (row.hash === hash) {
          return Promise.resolve(row.identity);
        }
      }
      return Promise.reject(
        new PersonaV2Error("AUTHORIZATION_DENIED", "Token inválido.", {
          authorizationReason: "identity_invalid",
        }),
      );
    },
    async persona(identity: ConsumerIdentity): Promise<Persona> {
      const persona = await input.loadPersona(identity.personaId);
      if (!persona) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Persona indisponível.");
      }
      return persona;
    },
    async sources(identity: ConsumerIdentity): Promise<readonly Source[]> {
      const listed = [
        ...((await input.listSources(identity.personaId)) ?? []),
        ...createdSources.filter((source) => source.personaId === identity.personaId),
      ];
      const allowed = new Set(
        filterGrantedSources(
          listed.map((source) => ({ id: source.id, name: source.name })),
          [...grantedSourceIds],
        ).map((source) => source.id),
      );
      return listed.filter((source) => allowed.has(source.id));
    },
    list(): Promise<readonly unknown[]> {
      return Promise.resolve([]);
    },
    search(): Promise<readonly unknown[]> {
      return Promise.resolve([]);
    },
    listPatterns(): Promise<readonly unknown[]> {
      return Promise.resolve([]);
    },
    knowledgeHistory(): Promise<{ items: readonly unknown[]; nextCursor: null }> {
      return Promise.resolve({ items: [], nextCursor: null });
    },
    compareKnowledge(): Promise<unknown> {
      return Promise.reject(
        new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Comparação não está ligada neste isolado."),
      );
    },
    readPattern(): Promise<unknown> {
      return Promise.reject(
        new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Padrão não está ligado neste isolado."),
      );
    },
    knowledgeGraph(): Promise<unknown> {
      return Promise.reject(
        new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Grafo não está ligado neste isolado."),
      );
    },
    read(): Promise<unknown> {
      return Promise.reject(
        new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Skill não está ligada neste isolado."),
      );
    },
  } as unknown as PersonaConsumerCatalog;

  const gestaoPersona: GestaoPersonaMcpSurface = {
    resolve(identity: ConsumerIdentity) {
      const row = tokens.get(identity.tokenId);
      if (row?.identity.personaId !== identity.personaId) return Promise.resolve(null);
      const names = tools.discoveredTools(row.session);
      return Promise.resolve({
        isolated: true,
        tools: names,
        async invoke(name: string, args: Record<string, unknown>) {
          const current = tokens.get(identity.tokenId);
          if (current?.identity.personaId === identity.personaId) {
            const result = await tools.invoke(
              name,
              { session: current.session, discovered: new Set(names) },
              args,
            );
            if (result.ok) return result.value;
          }
          throw new PersonaV2Error("AUTHORIZATION_DENIED", "Concessão de gestão recusada.");
        },
      });
    },
  };

  const issueClientGrant = async (
    issue: GestaoI01IssueGrantInput,
  ): Promise<GestaoI01IssuedGrant> => {
    const credentialsUpdatedAt = input.now();
    principals.put({
      principalType: "client",
      principalId: issue.clientId,
      status: "active",
      role: "client",
      authorityVersion: 1,
      credentialsUpdatedAt,
    });
    const payload: ManagementGrantIssueInput = {
      attemptId: randomUUID(),
      profile: "client",
      principalType: "client",
      principalId: issue.clientId,
      personaId: issue.personaId,
      origin,
      actions: issue.actions ?? ["consultar", "primeiro_pedido_selecionados", "reenviar"],
      agentIds: issue.agentIds ?? [],
      expiresAt: new Date(credentialsUpdatedAt.getTime() + GRANT_TTL_MS),
      authorityVersion: 1,
      credentialsUpdatedAt,
      bindingRevision: 1,
      actor: "human_session",
    };
    const issued = await grantService.issue(payload);
    if (!issued.ok) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Emissão de concessão recusada.");
    }
    accountDirectory.set(issued.value.grant.accountRef, issue.clientId);
    const bearer = input.crypto.randomToken(32);
    const tokenId = randomUUID();
    const identity: ConsumerIdentity = {
      personaId: issue.personaId,
      tokenId,
      tokenVersion: 1,
      personaVersion: 1,
    };
    const consent: H03ConsentimentoV1 | null =
      issue.selectedGrantIds === "omit"
        ? null
        : {
            connectionId: randomUUID(),
            perfil: "cliente",
            personaId: issue.personaId,
            selectedGrantIds: issue.selectedGrantIds ?? [issued.value.grant.grantId],
            grants: [issued.value.grant],
          };
    const session: GestaoPersonaSession = {
      personaId: issue.personaId,
      origin,
      authorityVersion: 1,
      credentialsUpdatedAt,
      bindings: [{ proof: issued.value.proof, grant: issued.value.grant }],
      consent,
    };
    tokens.set(tokenId, {
      identity,
      session,
      hash: input.crypto.sha256Hex(bearer),
    });
    return {
      bearer,
      proof: issued.value.proof,
      grantId: issued.value.grant.grantId,
      accountRef: issued.value.grant.accountRef,
      identity,
    };
  };

  return {
    origins,
    grantService,
    tools,
    setups: isolatedSetups,
    t01PersonaTools: () => {
      input.app.all(
        "/mcp",
        createPersonaV2McpHandler(
          catalog,
          input.publicBaseUrl,
          undefined,
          undefined,
          undefined,
          undefined,
          setups,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          gestaoPersona,
        ),
      );
    },
    issueClientGrant,
    bindCreatedSource(source: Source, granted: boolean): void {
      createdSources.push(source);
      if (granted) {
        grantedSourceIds.add(source.id);
      }
    },
  };
}
