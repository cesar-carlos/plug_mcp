import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ManagementGrantAccessService } from "../../../src/application/persona-v2/gestao/grant-access-service.js";
import {
  ManagementGrantService,
  type ManagementGrantIssueInput,
} from "../../../src/application/persona-v2/gestao/grant-service.js";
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

describe("T01 grant-gated access cycle wiring", () => {
  it("sends an authorized first request via requestAccess and never decides with the Bearer proof", async () => {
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
    const requestId = randomUUID();
    principals.put(snapshot({ principalType: "client", principalId: clientId }));
    const issued = await grantService.issue(
      issueInput({
        profile: "client",
        principalType: "client",
        principalId: clientId,
        personaId,
        actions: ["consultar", "primeiro_pedido_selecionados", "preparar_decisao"],
        agentIds: [agentA],
      }),
    );
    expect(issued.ok).toBe(true);
    if (!issued.ok) {
      return;
    }

    let requested: string[] = [];
    const access = new ManagementGrantAccessService(grantService, {
      async readPair(input) {
        return {
          requestId,
          roundId: randomUUID(),
          revision: 1,
          clientId: input.clientId,
          agentId: input.agentId,
          estado: "pending",
        };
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
    });

    const sent = await access.requestAccess({
      presentation: {
        proof: issued.value.proof,
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId,
      },
      clientId,
      agentIds: [agentA],
      action: "primeiro_pedido_selecionados",
    });
    expect(sent.ok).toBe(true);
    expect(requested).toEqual([agentA]);

    const blocked = access.decideByDelegatedProof(randomUUID());
    expect(blocked.ok).toBe(false);
  });

  it("does not call requestAccess when the grant cannot send the agent", async () => {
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
        actions: ["consultar"],
        agentIds: [agentA],
      }),
    );
    expect(issued.ok).toBe(true);
    if (!issued.ok) {
      return;
    }
    let called = 0;
    const access = new ManagementGrantAccessService(grantService, {
      async readPair() {
        return null;
      },
      async requestAccess() {
        called += 1;
        return {
          requested: [],
          alreadyApproved: [],
          reopened: [],
          newRequests: [],
          debounced: [],
        };
      },
    });
    const denied = await access.requestAccess({
      presentation: {
        proof: issued.value.proof,
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId,
      },
      clientId,
      agentIds: [agentA],
      action: "primeiro_pedido_selecionados",
    });
    expect(denied.ok).toBe(false);
    expect(called).toBe(0);
  });
});
