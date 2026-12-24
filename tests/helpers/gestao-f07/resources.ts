/**
 * F07 resource isolation. Ports are exclusive to this harness.
 * Never use 5188, 5288, 5298, 5308, 5318, 5328, 5338 or 5348.
 */
export const GESTAO_F07_TASK = "F07" as const;

export const GESTAO_F07_PORTS = {
  mcp: 5358,
} as const;

export const GESTAO_F07_HOST = "127.0.0.1" as const;

export const GESTAO_F07_ORIGIN = `http://${GESTAO_F07_HOST}:${GESTAO_F07_PORTS.mcp}` as const;

export const GESTAO_F07_OUTPUT_DIR = "test-results/gestao-f07" as const;
