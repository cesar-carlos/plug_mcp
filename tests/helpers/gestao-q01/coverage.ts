import {
  duplicateInventoryIds,
  loadGestaoQ01Inventory,
  type GestaoQ01Inventory,
} from "./inventory-adapter.js";
import { GESTAO_Q01_FAILURE_CATALOG } from "./failure-catalog.js";

export interface GestaoQ01TestCoverage {
  readonly id: string;
  readonly scenario: string;
  readonly test: string;
  readonly status: "harness" | "skipped-until-services" | "pending-module";
}

/** Structure of coverage for V01. Does not replace the P00 verifier. */
export const GESTAO_Q01_TEST_COVERAGE: readonly GestaoQ01TestCoverage[] = [
  {
    id: "H003",
    scenario: "V04",
    test: "tests/gestao-q01/v04-requests.test.ts",
    status: "harness",
  },
  {
    id: "H004",
    scenario: "V04",
    test: "tests/gestao-q01/v04-requests.test.ts",
    status: "harness",
  },
  {
    id: "H005",
    scenario: "V04",
    test: "tests/gestao-q01/v04-requests.test.ts",
    status: "harness",
  },
  {
    id: "H015",
    scenario: "V05",
    test: "tests/gestao-q01/v05-decisions.test.ts",
    status: "harness",
  },
  {
    id: "H016",
    scenario: "V05",
    test: "tests/gestao-q01/v05-decisions.test.ts",
    status: "harness",
  },
  {
    id: "H017",
    scenario: "V05",
    test: "tests/gestao-q01/v05-decisions.test.ts",
    status: "harness",
  },
  {
    id: "H057",
    scenario: "V05",
    test: "tests/gestao-q01/v05-decisions.test.ts",
    status: "harness",
  },
  {
    id: "H058",
    scenario: "V05",
    test: "tests/gestao-q01/v05-decisions.test.ts",
    status: "harness",
  },
  {
    id: "H059",
    scenario: "V05",
    test: "tests/gestao-q01/v05-decisions.test.ts",
    status: "harness",
  },
  {
    id: "H060",
    scenario: "V05",
    test: "tests/gestao-q01/v05-decisions.test.ts",
    status: "harness",
  },
  {
    id: "H014",
    scenario: "V22",
    test: "tests/gestao-q01/v22-replicas.test.ts",
    status: "skipped-until-services",
  },
  {
    id: "H019",
    scenario: "V22",
    test: "tests/gestao-q01/v22-replicas.test.ts",
    status: "skipped-until-services",
  },
];

export interface GestaoQ01CoverageReport {
  readonly inventory: {
    readonly source: GestaoQ01Inventory["source"];
    readonly path: string;
    readonly count: number;
    readonly http: number;
    readonly rpc: number;
  };
  readonly duplicates: readonly string[];
  readonly missingTask: readonly string[];
  readonly missingScenario: readonly string[];
  readonly q01Minimum: {
    readonly scenarios: readonly string[];
    readonly inventoryHits: readonly string[];
    readonly missingFromInventory: readonly string[];
  };
  readonly tests: readonly GestaoQ01TestCoverage[];
  readonly failures: number;
  readonly adapterReadyForOfficialJson: boolean;
}

/** V01 is the coverage comparator itself, not a per-operation case in api.md. */
const Q01_INVENTORY_SCENARIOS = ["V04", "V05", "V22"] as const;
const Q01_SCENARIOS = ["V01", "V04", "V05", "V22"] as const;

export const buildGestaoQ01CoverageReport = (root?: string): GestaoQ01CoverageReport => {
  const inventory = loadGestaoQ01Inventory(root);
  const missingTask = inventory.rows.filter((row) => row.task === "").map((row) => row.id);
  const missingScenario = inventory.rows.filter((row) => row.scenario === "").map((row) => row.id);
  const inventoryHits = inventory.rows
    .filter((row) => (Q01_INVENTORY_SCENARIOS as readonly string[]).includes(row.scenario))
    .map((row) => `${row.id}:${row.scenario}`);
  const coveredScenarios = new Set(inventory.rows.map((row) => row.scenario));
  const missingFromInventory = Q01_INVENTORY_SCENARIOS.filter(
    (scenario) => !coveredScenarios.has(scenario),
  );
  return {
    inventory: {
      source: inventory.source,
      path: inventory.path,
      count: inventory.rows.length,
      http: inventory.rows.filter((row) => row.kind === "http").length,
      rpc: inventory.rows.filter((row) => row.kind === "rpc").length,
    },
    duplicates: duplicateInventoryIds(inventory.rows),
    missingTask,
    missingScenario,
    q01Minimum: {
      scenarios: Q01_SCENARIOS,
      inventoryHits,
      missingFromInventory,
    },
    tests: GESTAO_Q01_TEST_COVERAGE,
    failures: GESTAO_Q01_FAILURE_CATALOG.length,
    adapterReadyForOfficialJson: inventory.source === "official-json",
  };
};
