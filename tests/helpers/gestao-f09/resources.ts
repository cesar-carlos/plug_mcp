/**
 * F09 resource isolation. Ports are exclusive to this harness.
 * Never use 5188, 5288, 5298, 5308, 5318, 5328, 5338, 5348, 5358 or 5368.
 */
export const GESTAO_F09_TASK = "F09" as const;

export const GESTAO_F09_PORTS = {
  mcp: 5378,
} as const;

export const GESTAO_F09_HOST = "127.0.0.1" as const;

export const GESTAO_F09_ORIGIN = `http://${GESTAO_F09_HOST}:${GESTAO_F09_PORTS.mcp}` as const;

export const GESTAO_F09_OUTPUT_DIR = "test-results/gestao-f09" as const;
