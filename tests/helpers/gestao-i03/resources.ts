export const GESTAO_I03_TASK = "I03" as const;

export const GESTAO_I03_PORTS = {
  mcp: 5408,
} as const;

export const GESTAO_I03_HOST = "127.0.0.1" as const;

export const GESTAO_I03_ORIGIN = `http://${GESTAO_I03_HOST}:${GESTAO_I03_PORTS.mcp}` as const;

export const GESTAO_I03_OUTPUT_DIR = "test-results/gestao-i03" as const;
