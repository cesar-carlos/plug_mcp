import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  createGestaoI03App,
  gestaoI03MountsCoverage,
  gestaoI03MountsManagementRoutes,
} from "../../src/composition/compose-gestao-i03.js";
import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { registerGestaoModules } from "../../src/composition/gestao-registration.js";
import express from "express";
import { GESTAO_I03_ORIGIN } from "../helpers/gestao-i03/resources.js";
import {
  I03_ISOLATED_CAPABILITIES,
  I03_PRODUCTION_CAPABILITIES,
  capabilitiesByStatus,
} from "../../src/application/persona-v2/gestao/i03-capabilities.js";

const root = resolve(".");

describe("I03 isolated HTTP 5408", () => {
  const { app } = createGestaoI03App({ publicBaseUrl: GESTAO_I03_ORIGIN, root });

  it("serves health and coverage without mounting /management/* or /mcp/gestao", async () => {
    const health = await request(app).get("/api/i03/health");
    expect(health.status).toBe(200);
    expect(health.body.port).toBe(5408);
    expect(health.body.managementRoutesMounted).toBe(false);
    expect(health.body.mcpGestaoMounted).toBe(false);
    expect(health.body.firstFunctionalDelivery).toBe(false);
    expect(health.body.integralAcceptance).toBe(false);
    expect(health.body.h066Closed).toBe(false);
    expect(gestaoI03MountsManagementRoutes(app)).toBe(false);
    expect(gestaoI03MountsCoverage(app)).toBe(true);

    const missing = await request(app).get("/api/v1/management/agents");
    expect(missing.status).toBeGreaterThanOrEqual(400);
    const mcp = await request(app).post("/mcp/gestao");
    expect(mcp.status).toBeGreaterThanOrEqual(400);
  });

  it("reports update/return as skip and refuses free SQL", async () => {
    const update = await request(app).get("/api/i03/atualizacao-retorno");
    expect(update.status).toBe(200);
    expect(update.body.rehearsed).toBe(false);
    expect(update.body.verdict).toBe("skip");
    expect(String(update.body.reason)).toMatch(/Imagem CI/);
    expect(update.body.combinations).toHaveLength(6);
    for (const row of update.body.combinations as readonly { status: string }[]) {
      expect(row.status).toBe("skip");
    }

    const sql = await request(app).post("/api/i03/sql-livre").send({ sql: "SELECT 1" });
    expect(sql.status).toBe(403);
    expect(sql.body.code).toBe("GESTAO_FORBIDDEN");
  });

  it("classifies announced capabilities as present, refused or not_mounted", async () => {
    const body = await request(app).get("/api/i03/capacidades");
    expect(body.status).toBe(200);
    expect(body.body.liveRestAdapter).toBe(false);
    expect(body.body.items).toEqual([...I03_ISOLATED_CAPABILITIES]);
    expect(capabilitiesByStatus(I03_ISOLATED_CAPABILITIES, "present").map((row) => row.id)).toEqual(
      ["i03_coverage_report", "i03_health"],
    );
    expect(capabilitiesByStatus(I03_ISOLATED_CAPABILITIES, "refused").map((row) => row.id)).toEqual(
      ["sql_livre", "action_io_homologation"],
    );
    expect(
      capabilitiesByStatus(I03_ISOLATED_CAPABILITIES, "not_mounted").some(
        (row) => row.id === "live_hub_rest_adapter",
      ),
    ).toBe(true);
    expect(I03_PRODUCTION_CAPABILITIES.every((row) => row.status !== "present")).toBe(true);
  });

  it("rehearses isolated hook enable/disable without mounting production", () => {
    const empty = express();
    registerGestaoModules(empty, PRODUCTION_GESTAO_HOOKS);
    expect(gestaoI03MountsCoverage(empty)).toBe(false);
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoI03App");
  });
});

describe("I03 environment skips (skip ≠ pass)", () => {
  it.skip("V21 update/return with CI image and two-version expansion (no image; skip ≠ pass)", () => {
    expect(process.env.GESTAO_I03_CI_IMAGE).toBe("ready");
    expect.fail("CI image and online expansion are not available in this worktree");
  });

  it.skip("V05 CAS against pin REST H016 attemptId (pin ignores body; skip ≠ pass)", () => {
    expect(process.env.GESTAO_I03_PIN_CAS).toBe("1");
    expect.fail("pin REST H016 ignores attemptId; I03 does not overlay the pin");
  });

  it.skip("V23 Postgres two-version readers and OAuth browser (skip ≠ pass)", () => {
    expect(process.env.GESTAO_I03_POSTGRES).toBe("1");
    expect(process.env.GESTAO_I03_OAUTH_BROWSER).toBe("1");
    expect.fail("Postgres coexistence and OAuth browser are not available");
  });

  it.skip("H066 live RPC with all R lines (no socket; skip ≠ pass)", () => {
    expect(process.env.GESTAO_I03_LIVE_SOCKET).toBe("1");
    expect.fail("live socket is not available; H066 is not closed");
  });

  it.skip("F10 Windows/plug_agente recovery (skip ≠ pass)", () => {
    expect(process.env.GESTAO_I03_PLUG_AGENTE).toBe("ready");
    expect.fail("Windows/plug_agente cooperation is not available");
  });

  it.skip("F08 real SQL engines (skip ≠ pass)", () => {
    expect(process.env.GESTAO_I03_REAL_ENGINES).toBe("1");
    expect.fail("real SQL engines are deferred");
  });
});
