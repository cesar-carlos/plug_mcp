import { describe, expect, it } from "vitest";
import { buildGestaoQ01CoverageReport } from "../helpers/gestao-q01/coverage.js";
import {
  loadGestaoQ01Inventory,
  officialInventoryPath,
} from "../helpers/gestao-q01/inventory-adapter.js";
import { GESTAO_Q01_FAILURE_CATALOG } from "../helpers/gestao-q01/failure-catalog.js";

describe("Q01 V01 coverage structure", () => {
  it("reads the P00 HTTP and RPC inventory", () => {
    const inventory = loadGestaoQ01Inventory();
    expect(inventory.rows).toHaveLength(84 + 23);
    expect(inventory.rows.some((row) => row.id === "H084" && row.scenario === "V11")).toBe(true);
    expect(inventory.rows.some((row) => row.id === "H003" && row.scenario === "V04")).toBe(true);
    expect(inventory.rows.some((row) => row.id === "H016" && row.scenario === "V05")).toBe(true);
    expect(inventory.rows.some((row) => row.id === "H014" && row.scenario === "V22")).toBe(true);
    expect(inventory.rows.some((row) => row.id === "R001")).toBe(true);
    expect(inventory.source).toBe("official-json");
  });

  it("rejects duplicate IDs and missing task or scenario", () => {
    const report = buildGestaoQ01CoverageReport();
    expect(report.duplicates).toEqual([]);
    expect(report.missingTask).toEqual([]);
    expect(report.missingScenario).toEqual([]);
    expect(report.q01Minimum.missingFromInventory).toEqual([]);
    expect(report.inventory.http).toBe(84);
    expect(report.inventory.rpc).toBe(23);
  });

  it("maps Q01 harness tests without replacing the P00 verifier", () => {
    const report = buildGestaoQ01CoverageReport();
    expect(report.tests.every((item) => item.test.startsWith("tests/gestao-q01/"))).toBe(true);
    expect(report.tests.some((item) => item.scenario === "V04")).toBe(true);
    expect(report.tests.some((item) => item.scenario === "V05")).toBe(true);
    expect(report.tests.some((item) => item.scenario === "V22")).toBe(true);
    expect(report.adapterReadyForOfficialJson).toBe(Boolean(officialInventoryPath()));
    expect(report.failures).toBe(GESTAO_Q01_FAILURE_CATALOG.length);
  });
});
