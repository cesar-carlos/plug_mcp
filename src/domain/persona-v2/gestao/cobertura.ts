/** I03 coverage verdicts. Skip is never a pass. */

export const GESTAO_COVERAGE_VERDICTS = [
  "implemented",
  "validated_in_isolation",
  "depends_on_real_environment",
  "skip",
] as const;

export type GestaoCoverageVerdict = (typeof GESTAO_COVERAGE_VERDICTS)[number];

export const GESTAO_CAPABILITY_STATUSES = ["present", "refused", "not_mounted"] as const;

export type GestaoCapabilityStatus = (typeof GESTAO_CAPABILITY_STATUSES)[number];

export interface GestaoCoverageRow {
  readonly id: string;
  readonly kind: "http" | "rpc" | "scenario";
  readonly tarefa: string;
  readonly caso: string;
  readonly verdict: GestaoCoverageVerdict;
  readonly isolatedWorktree: string | null;
  readonly skipReason: string | null;
  readonly closedByI03: false;
  readonly notes: string;
}

export interface GestaoCapabilityRow {
  readonly id: string;
  readonly announced: string;
  readonly status: GestaoCapabilityStatus;
  readonly reason: string;
}

export interface GestaoUpdateReturnCombination {
  readonly name: string;
  readonly status: "done" | "skip";
  readonly reason: string;
}

export interface GestaoUpdateReturnReport {
  readonly rehearsed: false;
  readonly verdict: "skip";
  readonly reason: string;
  readonly combinations: readonly GestaoUpdateReturnCombination[];
  readonly localHookRehearsal: "isolated_enable_disable";
}

export interface GestaoCoverageCounts {
  readonly implemented: number;
  readonly validatedInIsolation: number;
  readonly dependsOnRealEnvironment: number;
  readonly skip: number;
  readonly total: number;
}

export interface GestaoCoverageReport {
  readonly task: "I03";
  readonly port: 5408;
  readonly firstFunctionalDelivery: false;
  readonly integralAcceptance: false;
  readonly productionNoop: true;
  readonly pinIntact: true;
  readonly h066Closed: false;
  readonly skipIsNotPass: true;
  readonly suitesNotSummed: true;
  readonly counts: GestaoCoverageCounts;
  readonly rows: readonly GestaoCoverageRow[];
  readonly reservationsNotClosed: readonly string[];
  readonly impediments: readonly string[];
}

export const I03_KNOWN_RESERVATIONS = [
  "V05_PIN_H016_IGNORES_ATTEMPT_ID",
  "V23_POSTGRES",
  "OAUTH_BROWSER",
  "LOOKUP_SETUP_PRODUCTION",
  "UNIQUE_PROOF_HASH",
  "PRISMA_TWO_REPLICAS",
  "H066_NOT_CLOSED",
  "F04_HUB_RPC_503",
  "F07_IO_HOMOLOGATION_OFF",
  "LIVE_SOCKET_ABSENT",
  "F08_REAL_ENGINES_DEFERRED",
  "R020_FINGERPRINT_INCOMPLETE",
  "F10_WINDOWS_PLUG_AGENTE",
  "F10_ROTATION_200_NOT_CLEANUP",
  "F06_CONFERIR_MEMORY_ONLY",
  "F02_RECOVER_EQUALS_ROTATE",
  "F02_TOMBSTONE_SUBSTITUTION",
] as const;

export type I03KnownReservation = (typeof I03_KNOWN_RESERVATIONS)[number];
