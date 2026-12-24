/**
 * F04 resource isolation. Ports are exclusive to this harness.
 * Never use 5188, 5288, 5298, 5308 or 5318.
 */
export const GESTAO_F04_TASK = "F04" as const;

export const GESTAO_F04_PORTS = {
  mcp: 5328,
} as const;

export const GESTAO_F04_HOST = "127.0.0.1" as const;

export const GESTAO_F04_ORIGIN = `http://${GESTAO_F04_HOST}:${GESTAO_F04_PORTS.mcp}` as const;

export const GESTAO_F04_OUTPUT_DIR = "test-results/gestao-f04" as const;
