import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoSql } from "../application/persona-v2/gestao-sql.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import { GESTAO_F08_PORT } from "../domain/persona-v2/gestao/sql.js";
import type { GestaoSqlHubPort } from "../domain/ports/gestao-sql.port.js";
import {
  gestaoSqlErrorHandler,
  registerGestaoSqlRoutes,
} from "../infrastructure/http/gestao-sql-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export { GESTAO_F08_PORT };

export interface GestaoF08ComposeInput {
  readonly publicBaseUrl: string;
  readonly hub: GestaoSqlHubPort;
  readonly now?: () => Date;
}

export interface GestaoF08Runtime {
  readonly app: Express;
  readonly sql: GestaoSql;
}

/**
 * Isolated HTTP compose for F08. Production compose-persona-v2 does not call this
 * and does not mount /management/*, /mcp/gestao or F07 actions.
 */
export function createGestaoF08App(input: GestaoF08ComposeInput): GestaoF08Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const sql = new GestaoSql(input.hub, input.now ?? (() => new Date()));
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f08Sql: (mounted) => {
      registerGestaoSqlRoutes(mounted, sql);
      mounted.get("/api/f08/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F08",
          port: GESTAO_F08_PORT,
          managementRoutesMounted: false,
          mcpGestaoMounted: false,
          f07Assumed: false,
          f04LiveSocket: false,
          h066Closed: false,
          realEngineCertified: false,
          productionMounted: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoSqlErrorHandler);
  return { app, sql };
}

export function gestaoF08MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}
