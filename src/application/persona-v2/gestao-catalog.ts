export const GESTAO_OAUTH_SCOPE = "se7e:gestao";

export const GESTAO_MCP_PATH = "/mcp/gestao";
export const GESTAO_OAUTH_MCP_PATH = "/mcp/gestao/chatgpt";
export const GESTAO_OAUTH_ISSUER_PATH = "/oauth/gestao";
export const GESTAO_RESOURCE_METADATA_PATH =
  "/.well-known/oauth-protected-resource/mcp/gestao/chatgpt";
export const GESTAO_AUTHORIZATION_METADATA_PATH =
  "/.well-known/oauth-authorization-server/oauth/gestao";

/** Catálogo mínimo da primeira entrega. T02 liga o runtime ao hub. */
export const GESTAO_TOOL_NAMES = [
  "listar_meus_agentes",
  "listar_solicitacoes_recebidas",
  "preparar_decisao_de_acesso",
] as const;

export type GestaoToolName = (typeof GESTAO_TOOL_NAMES)[number];

export const GESTAO_ACTIONS = GESTAO_TOOL_NAMES;

export const isGestaoToolName = (name: string): name is GestaoToolName =>
  (GESTAO_TOOL_NAMES as readonly string[]).includes(name);

export const gestaoToolDescriptors = (): readonly {
  name: GestaoToolName;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, never>;
    additionalProperties: false;
  };
}[] =>
  GESTAO_TOOL_NAMES.map((name) => ({
    name,
    description:
      name === "preparar_decisao_de_acesso"
        ? "Prepara a revisão humana de um pedido. Não aprova, recusa nem executa SQL."
        : "Lista recursos de gestão do titular. Não acessa skills, fontes nem SQL.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  }));

export const gestaoOAuthPolicy = (
  publicBaseUrl: string,
  clients: Readonly<Record<string, readonly string[]>>,
): { issuer: string; resource: string; clients: Readonly<Record<string, readonly string[]>> } => {
  const origin = new URL(publicBaseUrl).origin;
  return {
    issuer: `${origin}${GESTAO_OAUTH_ISSUER_PATH}`,
    resource: `${origin}${GESTAO_OAUTH_MCP_PATH}`,
    clients,
  };
};
