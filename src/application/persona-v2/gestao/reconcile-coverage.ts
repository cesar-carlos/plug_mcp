import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { resolve } from "node:path";
import type {
  GestaoCoverageCounts,
  GestaoCoverageReport,
  GestaoCoverageRow,
} from "../../../domain/persona-v2/gestao/cobertura.js";
import type {
  GestaoInventario,
  GestaoOperacao,
} from "../../../domain/persona-v2/gestao/inventario.js";
import {
  I03_ID_OVERRIDES,
  I03_IMPEDIMENTS,
  I03_SCENARIOS,
  I03_TASK_EVIDENCE,
  i03ReservationsNotClosed,
} from "./i03-evidence.js";
import { assertInventoryInvariants, parseApiMarkdown } from "./parse-api-md.js";
import { GESTAO_INVENTORY_FILE } from "./refs.js";

// A module-level assertion cannot establish coverage of an individual operation.
const fallbackEvidence = (tarefa: string): (typeof I03_TASK_EVIDENCE)[string] => ({
  verdict: "skip",
  isolatedWorktree: I03_TASK_EVIDENCE[tarefa]?.isolatedWorktree ?? null,
  skipReason: `Sem evidência individual da operação em ${tarefa}.`,
  notes: "Exige teste identificado por operação e revisão.",
});

const rowForOperation = (op: GestaoOperacao): GestaoCoverageRow => {
  const override = I03_ID_OVERRIDES[op.id];
  const base = override ?? fallbackEvidence(op.tarefa);
  return {
    id: op.id,
    kind: op.kind,
    tarefa: op.tarefa,
    caso: op.caso,
    verdict: base.verdict,
    isolatedWorktree: base.isolatedWorktree,
    skipReason: base.skipReason,
    closedByI03: false,
    notes: base.notes,
  };
};

export const countCoverage = (rows: readonly GestaoCoverageRow[]): GestaoCoverageCounts => {
  const counts = {
    implemented: 0,
    validatedInIsolation: 0,
    dependsOnRealEnvironment: 0,
    skip: 0,
    total: rows.length,
  };
  for (const row of rows) {
    switch (row.verdict) {
      case "implemented":
        counts.implemented += 1;
        break;
      case "validated_in_isolation":
        counts.validatedInIsolation += 1;
        break;
      case "depends_on_real_environment":
        counts.dependsOnRealEnvironment += 1;
        break;
      case "skip":
        counts.skip += 1;
        break;
      default: {
        const _never: never = row.verdict;
        void _never;
      }
    }
  }
  return counts;
};

export const loadCommittedInventory = (root: string): GestaoInventario =>
  JSON.parse(readFileSync(resolve(root, GESTAO_INVENTORY_FILE), "utf8")) as GestaoInventario;

export const reconcileCoverage = (root: string): GestaoCoverageReport => {
  const markdown = readFileSync(resolve(root, "docs/features/gestao-plug-server/api.md"), "utf8");
  const parsed = parseApiMarkdown(markdown);
  const committed = loadCommittedInventory(root);
  assertInventoryInvariants(parsed);
  if (
    !isDeepStrictEqual(parsed.http, committed.http) ||
    !isDeepStrictEqual(parsed.rpc, committed.rpc)
  ) {
    throw new Error("I03 inventory map and committed JSON disagree on HTTP/RPC operations.");
  }
  const rows: GestaoCoverageRow[] = [
    ...parsed.http.map(rowForOperation),
    ...parsed.rpc.map(rowForOperation),
    ...I03_SCENARIOS,
  ];
  const h066 = rows.find((row) => row.id === "H066");
  if (h066?.verdict !== "skip") {
    throw new Error("I03 must not close H066.");
  }
  for (const row of rows) {
    if (row.verdict === "skip" && !row.skipReason?.length) {
      throw new Error(`Skip without reason: ${row.id}`);
    }
  }
  return {
    task: "I03",
    port: 5408,
    firstFunctionalDelivery: false,
    integralAcceptance: false,
    productionNoop: true,
    pinIntact: true,
    h066Closed: false,
    skipIsNotPass: true,
    suitesNotSummed: true,
    counts: countCoverage(rows),
    rows,
    reservationsNotClosed: i03ReservationsNotClosed(),
    impediments: I03_IMPEDIMENTS,
  };
};

export const coverageIds = (
  report: GestaoCoverageReport,
  kind: GestaoCoverageRow["kind"],
): string[] => report.rows.filter((row) => row.kind === kind).map((row) => row.id);
