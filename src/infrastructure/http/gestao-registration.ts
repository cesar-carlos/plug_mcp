import type { Express, Request } from "express";
import type { GestaoOAuth } from "../../application/persona-v2/gestao-oauth.js";
import type { GestaoTokens } from "../../application/persona-v2/gestao-tokens.js";
import type { GestaoConsoleSessionPort } from "../../domain/ports/gestao-credential.port.js";
import type { LoggerPort } from "../../domain/ports/logger.port.js";
import { registerGestaoOAuthRoutes } from "./gestao-oauth.js";
import { registerGestaoTokenRoutes } from "./gestao-tokens.js";
import { registerGestaoMcpRoutes } from "../mcp/gestao-http.js";

export interface GestaoCredentialMount {
  readonly oauth: GestaoOAuth;
  readonly tokens: GestaoTokens;
  readonly publicBaseUrl: string;
  readonly logger?: LoggerPort;
  /**
   * Stub MCP (`GESTAO_CATALOG_PENDING`). Isolated I01 that also mounts
   * `t02OwnerTools` sets this false so T02 owns `/mcp/gestao`.
   */
  readonly mountMcp?: boolean;
}

/**
 * Ponto de registro para P00. Não monta em `compose-persona-v2`.
 * Ligar depois de `profileTransport.afterAdminSession` para CSRF de `/api/gestao`.
 * T02 reusa o catálogo exportado por `gestao-catalog.ts`.
 */
export const registerGestaoCredentialSurface = (
  app: Express,
  input: GestaoCredentialMount & {
    sessions?: GestaoConsoleSessionPort;
    readSessionId?: (req: Request) => string;
  },
): void => {
  registerGestaoOAuthRoutes(app, input.oauth, input.logger);
  if (input.mountMcp !== false) {
    registerGestaoMcpRoutes(app, {
      publicBaseUrl: input.publicBaseUrl,
      tokens: input.tokens,
      oauth: input.oauth,
      logger: input.logger,
    });
  }
  if (input.sessions && input.readSessionId) {
    registerGestaoTokenRoutes(app, {
      tokens: input.tokens,
      sessions: input.sessions,
      readSessionId: input.readSessionId,
    });
  }
};
