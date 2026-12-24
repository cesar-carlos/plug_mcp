import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoAdmin } from "../application/persona-v2/gestao-admin.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import { GESTAO_F09_PORT } from "../domain/persona-v2/gestao/admin.js";
import type { GestaoAdminHubPort } from "../domain/ports/gestao-admin.port.js";
import {
  gestaoAdminErrorHandler,
  registerGestaoAdminRoutes,
} from "../infrastructure/http/gestao-admin-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export interface GestaoF09ComposeInput {
  readonly publicBaseUrl: string;
  readonly hub: GestaoAdminHubPort;
  readonly now?: () => Date;
}

export interface GestaoF09Runtime {
  readonly app: Express;
  readonly admin: GestaoAdmin;
}

/**
 * Isolated HTTP compose for F09. Production compose-persona-v2 does not call this
 * and does not mount /management/* or /mcp/gestao.
 */
export function createGestaoF09App(input: GestaoF09ComposeInput): GestaoF09Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const admin = new GestaoAdmin(input.hub, input.now ?? (() => new Date()));
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f09Admin: (mounted) => {
      registerGestaoAdminRoutes(mounted, admin);
      mounted.get("/api/f09/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F09",
          port: GESTAO_F09_PORT,
          managementRoutesMounted: false,
          mcpGestaoMounted: false,
          liveSocketAssumed: false,
          recoverInstallation: false,
          origin,
        });
      });
      mounted.get("/api/admin/personas/:id/fontes", (_req, res) => {
        res.status(403).json({
          error: {
            code: "GESTAO_FORBIDDEN",
            httpStatus: 403,
            retry: false,
            message: "Token administrativo não acessa skills, fontes ou SQL.",
          },
        });
      });
    },
  });

  app.use(gestaoAdminErrorHandler);
  return { app, admin };
}

export function gestaoF09MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}
