/**
 * F01 resource isolation. Ports are exclusive to this harness.
 * Never use 5188 (persona browser) or 5288 (Q01/I02).
 */
export const GESTAO_F01_TASK = "F01" as const;

export const GESTAO_F01_PORTS = {
  mcp: 5298,
  email: 5299,
} as const;

export const GESTAO_F01_HOST = "127.0.0.1" as const;

export const GESTAO_F01_ORIGIN = `http://${GESTAO_F01_HOST}:${GESTAO_F01_PORTS.mcp}` as const;

export const GESTAO_F01_OUTPUT_DIR = "test-results/gestao-f01" as const;
