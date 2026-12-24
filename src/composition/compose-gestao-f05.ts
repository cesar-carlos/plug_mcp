import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoDispositivos } from "../application/persona-v2/gestao-dispositivos.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import type {
  GestaoDispositivosSessionPort,
  GestaoF05Clock,
  GestaoPwaHubPort,
} from "../domain/ports/gestao-dispositivos.port.js";
import {
  gestaoDispositivosErrorHandler,
  registerGestaoDispositivosRoutes,
} from "../infrastructure/http/gestao-dispositivos-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export const GESTAO_F05_PORT = 5338 as const;

export interface GestaoF05ComposeInput {
  readonly publicBaseUrl: string;
  readonly sessions: GestaoDispositivosSessionPort;
  readonly hub: GestaoPwaHubPort;
  readonly clock?: GestaoF05Clock;
}

export interface GestaoF05Runtime {
  readonly app: Express;
  readonly dispositivos: GestaoDispositivos;
}

/**
 * Isolated HTTP compose for F05. Production compose-persona-v2 does not call this
 * and does not mount /management/* or gestão hooks.
 */
export function createGestaoF05App(input: GestaoF05ComposeInput): GestaoF05Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const clock: GestaoF05Clock = input.clock ?? { now: () => new Date() };
  const dispositivos = new GestaoDispositivos(input.sessions, input.hub, clock);
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f05Dispositivos: (mounted) => {
      registerGestaoDispositivosRoutes(mounted, { dispositivos, origin });
      mounted.get("/api/f05/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F05",
          port: GESTAO_F05_PORT,
          managementRoutesMounted: false,
          serviceWorker: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoDispositivosErrorHandler);
  return { app, dispositivos };
}

export function gestaoF05MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => (layer.route?.path ?? "").includes("/management/"));
}
