/**
 * Q01 resource isolation. Ports, database prefixes and output directories
 * are exclusive to this harness so other gestão worktrees do not collide.
 * Never point these at operational accounts or databases.
 */
export const GESTAO_Q01_TASK = "Q01" as const;

/** Loopback ports reserved for the Q01 harness. Existing persona browser tests keep 5188. */
export const GESTAO_Q01_PORTS = {
  mcp: 5288,
  hubReplicaA: 5381,
  hubReplicaB: 5382,
  agent: 5383,
  email: 5384,
} as const;

export const GESTAO_Q01_HOST = "127.0.0.1" as const;

export const GESTAO_Q01_ORIGIN = `http://${GESTAO_Q01_HOST}:${GESTAO_Q01_PORTS.mcp}` as const;

export const GESTAO_Q01_OUTPUT_DIR = "test-results/gestao-q01" as const;

export const GESTAO_Q01_STATE_PATH = "node_modules/.cache/gestao-q01-browser-state.json" as const;

export const GESTAO_Q01_PROFILE_DIR = `${GESTAO_Q01_OUTPUT_DIR}/profiles` as const;

/** Disposable database name prefixes. Each run appends a 32-hex suffix and `_test`. */
export const GESTAO_Q01_DATABASE_PREFIXES = {
  mcp: "gestao_q01_mcp",
  hub: "gestao_q01_hub",
  dataA: "gestao_q01_data_a",
  dataB: "gestao_q01_data_b",
} as const;

const DATABASE_NAME = /^gestao_q01_(?:mcp|hub|data_[ab])_[a-f0-9]{32}_test$/;

export const isGestaoQ01DatabaseName = (name: string): boolean => DATABASE_NAME.test(name);

export const gestaoQ01DatabaseName = (
  prefix: (typeof GESTAO_Q01_DATABASE_PREFIXES)[keyof typeof GESTAO_Q01_DATABASE_PREFIXES],
  run: string,
): string => {
  if (!/^[a-f0-9]{32}$/.test(run)) {
    throw new Error("Run Q01 inválido.");
  }
  return `${prefix}_${run}_test`;
};

export const GESTAO_Q01_SENTINEL = "GESTAO_Q01_SENTINEL_SECRET_NEVER_LEAK" as const;

export const GESTAO_Q01_HUB_CHECKOUT_ENV = "GESTAO_Q01_HUB_CHECKOUT" as const;
export const GESTAO_Q01_HUB_A_URL_ENV = "GESTAO_Q01_HUB_A_URL" as const;
export const GESTAO_Q01_HUB_B_URL_ENV = "GESTAO_Q01_HUB_B_URL" as const;

export const gestaoQ01ServicesAvailable = (): boolean =>
  Boolean(process.env.PERSONA_V2_TEST_DATABASE_URL);

export const gestaoQ01HubWorktreeAvailable = (): boolean =>
  Boolean(process.env.GESTAO_Q01_HUB_CHECKOUT) || Boolean(process.env.GESTAO_Q01_HUB_A_URL);
