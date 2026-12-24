/** F05 resource isolation. Ports are exclusive to this harness. */

export const GESTAO_F05_TASK = "F05" as const;

export const GESTAO_F05_PORTS = {
  mcp: 5338,
} as const;

export const GESTAO_F05_HOST = "127.0.0.1" as const;

export const GESTAO_F05_ORIGIN = `http://${GESTAO_F05_HOST}:${GESTAO_F05_PORTS.mcp}` as const;

export const GESTAO_F05_OUTPUT_DIR = "test-results/gestao-f05" as const;
