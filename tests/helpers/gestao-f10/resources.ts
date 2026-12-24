/**
 * F10 resource isolation. Ports are exclusive to this harness.
 * Never use 5388 (I02 hub) or other gestão ports.
 */
export const GESTAO_F10_TASK = "F10" as const;

export const GESTAO_F10_PORTS = {
  mcp: 5398,
} as const;

export const GESTAO_F10_HOST = "127.0.0.1" as const;

export const GESTAO_F10_ORIGIN = `http://${GESTAO_F10_HOST}:${GESTAO_F10_PORTS.mcp}` as const;

export const GESTAO_F10_OUTPUT_DIR = "test-results/gestao-f10" as const;
