import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoCatalogo } from "../application/persona-v2/gestao-catalogo.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import type { GestaoCatalogoHubPort } from "../domain/ports/gestao-catalogo.port.js";
import {
  gestaoCatalogoErrorHandler,
  registerGestaoCatalogoRoutes,
} from "../infrastructure/http/gestao-catalogo-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export interface GestaoF03ComposeInput {
  readonly publicBaseUrl: string;
  readonly hub: GestaoCatalogoHubPort;
}

export interface GestaoF03Runtime {
  readonly app: Express;
  readonly catalogo: GestaoCatalogo;
}

/**
 * Isolated HTTP compose for F03. Production compose-persona-v2 does not call this
 * and does not mount /management/* , /mcp/gestao or gestão hooks.
 */
export function createGestaoF03App(input: GestaoF03ComposeInput): GestaoF03Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const catalogo = new GestaoCatalogo(input.hub);
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f03Catalogo: (mounted) => {
      registerGestaoCatalogoRoutes(mounted, catalogo);
      mounted.get("/api/f03/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F03",
          port: 5318,
          managementRoutesMounted: false,
          mcpGestaoMounted: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoCatalogoErrorHandler);
  return { app, catalogo };
}

export function gestaoF03MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}
