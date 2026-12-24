/**
 * I02 two-process ports. MCP stays on Q01 5288. Hub isolated process is 5388.
 * Never 5188 (persona browser hub always-approved).
 */
export const GESTAO_I02_PORTS = {
  mcp: 5288,
  hub: 5388,
} as const;

export const GESTAO_I02_HOST = "127.0.0.1" as const;

export const GESTAO_I02_MCP_ORIGIN = `http://${GESTAO_I02_HOST}:${GESTAO_I02_PORTS.mcp}` as const;

export const GESTAO_I02_HUB_ORIGIN = `http://${GESTAO_I02_HOST}:${GESTAO_I02_PORTS.hub}` as const;

export const GESTAO_I02_HUB_CHECKOUT_ENV = "GESTAO_I02_HUB_CHECKOUT" as const;

export const GESTAO_I02_HOST_HEADERS = {
  Host: `${GESTAO_I02_HOST}:${GESTAO_I02_PORTS.mcp}`,
  Origin: GESTAO_I02_MCP_ORIGIN,
} as const;

/** Isolated CIMD of the gestão OAuth client. Not public registration (F01). */
export const GESTAO_I02_OAUTH_CLIENT_ID =
  `${GESTAO_I02_MCP_ORIGIN}/gestao-oauth-client.json` as const;

export const GESTAO_I02_OAUTH_REDIRECT = `${GESTAO_I02_MCP_ORIGIN}/oauth/gestao-callback` as const;
