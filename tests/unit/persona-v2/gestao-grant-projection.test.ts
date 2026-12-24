import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ManagementGrantProjectionService } from "../../../src/application/persona-v2/gestao/grant-projection-service.js";
import { GestaoManagementGrant } from "../../../src/domain/persona-v2/gestao/grant-entity.js";

const grant = (agentIds: readonly string[]): GestaoManagementGrant =>
  new GestaoManagementGrant({
    id: randomUUID(),
    principalType: "client",
    clientId: randomUUID(),
    profile: "client",
    origin: "https://mcp.example.test",
    proofHash: "abc",
    actions: ["consultar"],
    agentIds,
    personaId: randomUUID(),
    authorityVersionAtIssue: 1,
    expiresAt: new Date("2027-01-22T22:00:00.000-04:00"),
    revokedAt: null,
    createdAt: new Date("2026-12-22T22:00:00.000-04:00"),
  });

describe("T01 grant projection filters before pagination", () => {
  it("counts only granted agents and pages after the filter", () => {
    const allowed = [randomUUID(), randomUUID()];
    const other = randomUUID();
    const projection = new ManagementGrantProjectionService();
    const page = projection.projectAgents({
      grant: grant(allowed),
      items: [
        { agentId: other, name: "Norte" },
        { agentId: allowed[0]!, name: "Sul" },
        { agentId: allowed[1]!, name: "Matriz" },
      ],
      offset: 0,
      limit: 1,
    });
    expect(page.total).toBe(2);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.agentId).toBe(allowed[0]);
    expect(page.items.some((item) => item.agentId === other)).toBe(false);
  });

  it("refuses an admin catalog for a personal token and refuses decide by proof", () => {
    const projection = new ManagementGrantProjectionService();
    const personal = grant([randomUUID()]);
    const refused = projection.refuseAdminCatalogForPersonalToken({
      grant: personal,
      catalogKind: "admin",
      supportId: randomUUID(),
    });
    expect(refused.ok).toBe(false);
    expect(projection.refuseDecisionByDelegatedProof(randomUUID()).ok).toBe(false);
  });
});
