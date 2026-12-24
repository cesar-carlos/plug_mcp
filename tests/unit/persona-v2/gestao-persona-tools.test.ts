import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ManagementGrantAccessService } from "../../../src/application/persona-v2/gestao/grant-access-service.js";
import { ManagementGrantProjectionService } from "../../../src/application/persona-v2/gestao/grant-projection-service.js";
import {
  ManagementGrantService,
  type ManagementGrantIssueInput,
} from "../../../src/application/persona-v2/gestao/grant-service.js";
import {
  GestaoPersonaTools,
  type GestaoPersonaSession,
  filterGrantedSources,
} from "../../../src/application/persona-v2/gestao/persona-tools.js";
import type { H03ConsentimentoV1 } from "../../../src/application/persona-v2/gestao/h03-contract.js";
import type { GestaoPrincipalSnapshot } from "../../../src/domain/ports/gestao-grant.port.js";
import {
  MemoryGestaoGrantStore,
  MemoryGestaoPrincipalStore,
} from "../../../src/infrastructure/persistence/memory/memory-gestao-grants.js";

const ORIGIN = "https://mcp.example.test";
const now = new Date("2026-12-22T22:00:00.000-04:00");
const expiresAt = new Date("2027-01-22T22:00:00.000-04:00");

const snapshot = (
  overrides: Partial<GestaoPrincipalSnapshot> &
    Pick<GestaoPrincipalSnapshot, "principalType" | "principalId">,
): GestaoPrincipalSnapshot => ({
  status: "active",
  role: "client",
  authorityVersion: 1,
  credentialsUpdatedAt: now,
  ...overrides,
});

const issueInput = (
  overrides: Partial<ManagementGrantIssueInput> &
    Pick<ManagementGrantIssueInput, "principalType" | "principalId" | "profile">,
): ManagementGrantIssueInput => ({
  attemptId: randomUUID(),
  personaId: overrides.profile === "client" ? randomUUID() : null,
  origin: ORIGIN,
  actions: ["consultar"],
  agentIds: [],
  expiresAt,
  authorityVersion: 1,
  credentialsUpdatedAt: now,
  bindingRevision: 2,
  actor: "human_session",
  ...overrides,
});

describe("T01 persona tools", () => {
  it("V03/V09: empty consent hides tools; direct call is refused; one agent per intent", async () => {
    const grants = new MemoryGestaoGrantStore();
    const principals = new MemoryGestaoPrincipalStore();
    const grantService = new ManagementGrantService(
      grants,
      principals,
      new Set([ORIGIN]),
      () => now,
    );
    const clientId = randomUUID();
    const personaId = randomUUID();
    const agentA = randomUUID();
    principals.put(snapshot({ principalType: "client", principalId: clientId }));
    const issued = await grantService.issue(
      issueInput({
        profile: "client",
        principalType: "client",
        principalId: clientId,
        personaId,
        actions: ["consultar", "primeiro_pedido_selecionados", "reenviar"],
        agentIds: [agentA],
      }),
    );
    expect(issued.ok).toBe(true);
    if (!issued.ok) {
      return;
    }
    let requested: string[] = [];
    const tools = new GestaoPersonaTools(
      grantService,
      new ManagementGrantAccessService(grantService, {
        async readPair() {
          return null;
        },
        async requestAccess(_clientId, agentIds) {
          requested = [...agentIds];
          return {
            requested: agentIds,
            alreadyApproved: [],
            reopened: [],
            newRequests: agentIds,
            debounced: [],
          };
        },
      }),
      new ManagementGrantProjectionService(),
      {
        async listAgents() {
          return [{ agentId: agentA, name: "Vendas" }];
        },
        async listAccessRequests() {
          return [];
        },
      },
    );
    const emptyConsent: H03ConsentimentoV1 = {
      connectionId: randomUUID(),
      perfil: "cliente",
      personaId,
      selectedGrantIds: [],
      grants: [issued.value.grant],
    };
    const emptySession: GestaoPersonaSession = {
      personaId,
      origin: ORIGIN,
      authorityVersion: 1,
      credentialsUpdatedAt: now,
      bindings: [{ proof: issued.value.proof, grant: issued.value.grant }],
      consent: emptyConsent,
    };
    expect(tools.discoveredTools(emptySession)).toEqual([]);
    const hidden = await tools.invoke(
      "solicitar_acesso_agente",
      { session: emptySession, discovered: new Set(["solicitar_acesso_agente"]) },
      { accountRef: issued.value.grant.accountRef, agentId: agentA },
    );
    expect(hidden.ok).toBe(false);

    const liveSession: GestaoPersonaSession = {
      ...emptySession,
      consent: {
        ...emptyConsent,
        selectedGrantIds: [issued.value.grant.grantId],
      },
    };
    const discovered = new Set(tools.discoveredTools(liveSession));
    expect(discovered.has("solicitar_acesso_agente")).toBe(true);

    const mixed = await tools.requestAccess(
      liveSession,
      { accountRef: issued.value.grant.accountRef, agentIds: [agentA, randomUUID()] },
      "primeiro_pedido_selecionados",
    );
    expect(mixed.ok).toBe(false);
    expect(requested).toEqual([]);

    const sent = await tools.requestAccess(
      liveSession,
      { accountRef: issued.value.grant.accountRef, agentId: agentA },
      "primeiro_pedido_selecionados",
    );
    expect(sent.ok).toBe(true);
    expect(requested).toEqual([agentA]);

    const decided = tools.decideByDelegatedProof(randomUUID());
    expect(decided.ok).toBe(false);
  });

  it("V24: a created source does not appear without a data grant", () => {
    const sourceId = randomUUID();
    const listed = filterGrantedSources(
      [
        { id: sourceId, name: "Vendas" },
        { id: randomUUID(), name: "Outra" },
      ],
      [],
    );
    expect(listed).toEqual([]);
    expect(filterGrantedSources([{ id: sourceId, name: "Vendas" }], [sourceId])).toEqual([
      { id: sourceId, name: "Vendas" },
    ]);
  });
});
