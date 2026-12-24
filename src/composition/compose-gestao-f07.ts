import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoAcoes } from "../application/persona-v2/gestao-acoes.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import { GESTAO_F07_PORT } from "../domain/persona-v2/gestao/acoes.js";
import type { GestaoAcoesHubPort } from "../domain/ports/gestao-acoes.port.js";
import {
  gestaoAcoesErrorHandler,
  registerGestaoAcoesRoutes,
} from "../infrastructure/http/gestao-acoes-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export { GESTAO_F07_PORT };

export interface GestaoF07ComposeInput {
  readonly publicBaseUrl: string;
  readonly hub: GestaoAcoesHubPort;
  readonly now?: () => Date;
}

export interface GestaoF07Runtime {
  readonly app: Express;
  readonly acoes: GestaoAcoes;
}

/**
 * Isolated HTTP compose for F07. Production compose-persona-v2 does not call this
 * and does not mount /management/*, /mcp/gestao or ENABLE_ACTION_IO_HOMOLOGATION.
 */
export function createGestaoF07App(input: GestaoF07ComposeInput): GestaoF07Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const acoes = new GestaoAcoes(input.hub, input.now ?? (() => new Date()));
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f07Acoes: (mounted) => {
      registerGestaoAcoesRoutes(mounted, acoes);
      mounted.get("/api/f07/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F07",
          port: GESTAO_F07_PORT,
          managementRoutesMounted: false,
          mcpGestaoMounted: false,
          actionIoHomologation: false,
          f04InProduction: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoAcoesErrorHandler);
  return { app, acoes };
}

export function gestaoF07MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}
