/**
 * F06 resource isolation. Ports are exclusive to this harness.
 * Never use 5188, 5288, 5298, 5308, 5318, 5328 or 5338.
 */
export const GESTAO_F06_TASK = "F06" as const;

export const GESTAO_F06_PORTS = {
  mcp: 5348,
} as const;

export const GESTAO_F06_HOST = "127.0.0.1" as const;

export const GESTAO_F06_ORIGIN = `http://${GESTAO_F06_HOST}:${GESTAO_F06_PORTS.mcp}` as const;

export const GESTAO_F06_OUTPUT_DIR = "test-results/gestao-f06" as const;
