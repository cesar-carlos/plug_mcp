import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoEventos } from "../application/persona-v2/gestao-eventos.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import { GESTAO_F06_PORT } from "../domain/persona-v2/gestao/eventos.js";
import type {
  GestaoEventosHubPort,
  GestaoEventosSessionPort,
} from "../domain/ports/gestao-eventos.port.js";
import {
  gestaoEventosErrorHandler,
  registerGestaoEventosRoutes,
} from "../infrastructure/http/gestao-eventos-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export interface GestaoF06ComposeInput {
  readonly publicBaseUrl: string;
  readonly sessions: GestaoEventosSessionPort;
  readonly hub: GestaoEventosHubPort;
  readonly now?: () => Date;
}

export interface GestaoF06Runtime {
  readonly app: Express;
  readonly eventos: GestaoEventos;
}

/**
 * Isolated HTTP compose for F06. Production compose-persona-v2 does not call this
 * and does not mount /management/* or /mcp/gestao.
 */
export function createGestaoF06App(input: GestaoF06ComposeInput): GestaoF06Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const eventos = new GestaoEventos(input.sessions, input.hub, input.now ?? (() => new Date()));
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f06Eventos: (mounted) => {
      registerGestaoEventosRoutes(mounted, { eventos, origin });
      mounted.get("/api/f06/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F06",
          port: GESTAO_F06_PORT,
          managementRoutesMounted: false,
          mcpGestaoMounted: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoEventosErrorHandler);
  return { app, eventos };
}

export function gestaoF06MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}
