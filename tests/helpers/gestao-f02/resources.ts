/** F02 resource isolation. Ports are exclusive to this harness. */

export const GESTAO_F02_TASK = "F02" as const;

export const GESTAO_F02_PORTS = {
  mcp: 5308,
} as const;

export const GESTAO_F02_HOST = "127.0.0.1" as const;

export const GESTAO_F02_ORIGIN = `http://${GESTAO_F02_HOST}:${GESTAO_F02_PORTS.mcp}` as const;

export const GESTAO_F02_OUTPUT_DIR = "test-results/gestao-f02" as const;
