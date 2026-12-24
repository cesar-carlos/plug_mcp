import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createProductionManagementGrantService,
  PRODUCTION_GESTAO_HOOKS,
} from "../../../src/composition/gestao-container.js";
import { gestaoRegistrationManifest } from "../../../src/composition/gestao-registration.js";

describe("T01 production compose", () => {
  it("gates the manual runtime on MANAGEMENT_WEB and keeps isolated MCP origins empty until P00", async () => {
    expect(PRODUCTION_GESTAO_HOOKS.t01PersonaTools).toBeUndefined();
    expect(PRODUCTION_GESTAO_HOOKS.m06CredentialSurface).toBeUndefined();
    expect(PRODUCTION_GESTAO_HOOKS.t02OwnerTools).toBeUndefined();
    expect(gestaoRegistrationManifest().mountedByP00).toBe(false);

    const compose = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(compose).toContain("createProductionManagementGrantService");
    expect(compose).toContain("PRODUCTION_GESTAO_HOOKS");
    expect(compose).not.toMatch(/t01PersonaTools\s*:/);
    expect(compose).not.toMatch(/m06CredentialSurface\s*:/);
    expect(compose).not.toMatch(/t02OwnerTools\s*:/);
    expect(compose).toMatch(
      /const gestaoPersona\s*=\s*config\.PERSONA_V2_MANAGEMENT_WEB\s*\?\s*new PersonaManagement/,
    );

    const service = createProductionManagementGrantService();
    const issued = await service.issue({
      attemptId: randomUUID(),
      profile: "client",
      principalType: "client",
      principalId: randomUUID(),
      personaId: randomUUID(),
      origin: "https://mcp.example.test",
      actions: ["consultar"],
      agentIds: [],
      expiresAt: new Date("2027-01-22T22:00:00.000-04:00"),
      authorityVersion: 1,
      credentialsUpdatedAt: new Date("2026-12-22T22:00:00.000-04:00"),
      bindingRevision: 1,
      actor: "human_session",
    });
    expect(issued.ok).toBe(false);
  });
});
