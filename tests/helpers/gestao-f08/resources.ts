/**
 * F08 resource isolation. Ports are exclusive to this harness.
 * Never use 5188, 5288, 5298, 5308, 5318, 5328, 5338, 5348 or 5358.
 */
export const GESTAO_F08_TASK = "F08" as const;

export const GESTAO_F08_PORTS = {
  mcp: 5368,
} as const;

export const GESTAO_F08_HOST = "127.0.0.1" as const;

export const GESTAO_F08_ORIGIN = `http://${GESTAO_F08_HOST}:${GESTAO_F08_PORTS.mcp}` as const;

export const GESTAO_F08_OUTPUT_DIR = "test-results/gestao-f08" as const;
