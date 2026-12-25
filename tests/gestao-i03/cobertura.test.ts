import { dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import {
  coverageIds,
  loadCommittedInventory,
  reconcileCoverage,
} from "../../src/application/persona-v2/gestao/reconcile-coverage.js";
import { I03_KNOWN_RESERVATIONS } from "../../src/domain/persona-v2/gestao/cobertura.js";
import { parseApiMarkdown } from "../../src/application/persona-v2/gestao/parse-api-md.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const root = resolve(".");

describe("I03 coverage reconciliation", () => {
  const report = reconcileCoverage(root);

  it("accounts for every H/R line and V01–V26 without summing foreign suites", () => {
    const markdown = readFileSync(resolve(root, "docs/features/gestao-plug-server/api.md"), "utf8");
    const parsed = parseApiMarkdown(markdown);
    expect(coverageIds(report, "http")).toEqual(parsed.http.map((row) => row.id));
    expect(coverageIds(report, "rpc")).toEqual(parsed.rpc.map((row) => row.id));
    expect(coverageIds(report, "scenario")).toHaveLength(26);
    expect(coverageIds(report, "http")).toHaveLength(84);
    expect(coverageIds(report, "rpc")).toHaveLength(23);
    expect(report.counts.total).toBe(84 + 23 + 26);
    expect(
      report.counts.implemented +
        report.counts.validatedInIsolation +
        report.counts.dependsOnRealEnvironment +
        report.counts.skip,
    ).toBe(report.counts.total);
    expect(report.suitesNotSummed).toBe(true);
  });

  it("verifica operação por operação mesmo com o total correto na projeção local", () => {
    const inventory = loadCommittedInventory(root);
    const directory = mkdtempSync(resolve(tmpdir(), "i03-inventory-"));
    try {
      const map = resolve(directory, inventory.source);
      const file = resolve(directory, "contracts/gestao/inventory.json");
      mkdirSync(dirname(map), { recursive: true });
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(map, readFileSync(resolve(root, inventory.source)));
      const http = inventory.http.map((row) =>
        row.id === "H083" ? { ...row, canalIa: "Consultar" } : row,
      );
      writeFileSync(file, JSON.stringify({ ...inventory, http }));
      expect(() => reconcileCoverage(directory)).toThrow(/disagree on HTTP\/RPC operations/);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("does not declare first functional delivery, integral acceptance or H066 closed", () => {
    expect(report.firstFunctionalDelivery).toBe(false);
    expect(report.integralAcceptance).toBe(false);
    expect(report.productionNoop).toBe(true);
    expect(report.pinIntact).toBe(true);
    expect(report.h066Closed).toBe(false);
    expect(report.skipIsNotPass).toBe(true);
    const h066 = report.rows.find((row) => row.id === "H066");
    expect(h066?.verdict).toBe("skip");
    expect(h066?.closedByI03).toBe(false);
  });

  it("não propaga cobertura do módulo a operações sem prova individual", () => {
    expect(report.rows.find((row) => row.id === "H040")?.verdict).toBe("skip");
  });

  it("keeps skip distinct from pass and requires a reason", () => {
    const skips = report.rows.filter((row) => row.verdict === "skip");
    expect(skips.length).toBe(report.counts.skip);
    expect(skips.length).toBeGreaterThan(0);
    for (const row of skips) {
      expect(row.skipReason === null || row.skipReason.length === 0).toBe(false);
      expect(row.verdict).not.toBe("validated_in_isolation");
      expect(row.verdict).not.toBe("implemented");
    }
  });

  it("does not close the known reservations listed for I03", () => {
    expect(report.reservationsNotClosed).toEqual([...I03_KNOWN_RESERVATIONS]);
    const v05 = report.rows.find((row) => row.id === "V05");
    const v21 = report.rows.find((row) => row.id === "V21");
    const v23 = report.rows.find((row) => row.id === "V23");
    const r020 = report.rows.find((row) => row.id === "R020");
    expect(v05?.verdict).toBe("skip");
    expect(v21?.verdict).toBe("skip");
    expect(v23?.verdict).toBe("skip");
    expect(r020?.verdict).toBe("skip");
    expect(report.rows.every((row) => row.closedByI03 === false)).toBe(true);
  });
});
