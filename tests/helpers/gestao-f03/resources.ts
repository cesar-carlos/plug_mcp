/**
 * F03 resource isolation. Ports are exclusive to this harness.
 * Never use 5188, 5288, 5298 or 5308.
 */
export const GESTAO_F03_TASK = "F03" as const;

export const GESTAO_F03_PORTS = {
  mcp: 5318,
} as const;

export const GESTAO_F03_HOST = "127.0.0.1" as const;

export const GESTAO_F03_ORIGIN = `http://${GESTAO_F03_HOST}:${GESTAO_F03_PORTS.mcp}` as const;

export const GESTAO_F03_OUTPUT_DIR = "test-results/gestao-f03" as const;
