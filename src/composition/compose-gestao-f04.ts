import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoDiagnostico } from "../application/persona-v2/gestao-diagnostico.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import type { GestaoDiagnosticoHubPort } from "../domain/ports/gestao-diagnostico.port.js";
import {
  gestaoDiagnosticoErrorHandler,
  registerGestaoDiagnosticoRoutes,
} from "../infrastructure/http/gestao-diagnostico-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export const GESTAO_F04_PORT = 5328 as const;

export interface GestaoF04ComposeInput {
  readonly publicBaseUrl: string;
  readonly hub: GestaoDiagnosticoHubPort;
}

export interface GestaoF04Runtime {
  readonly app: Express;
  readonly diagnostico: GestaoDiagnostico;
}

/**
 * Isolated HTTP compose for F04. Production compose-persona-v2 does not call this
 * and does not mount /management/*, /mcp/gestao or ENABLE_ACTION_IO_HOMOLOGATION.
 */
export function createGestaoF04App(input: GestaoF04ComposeInput): GestaoF04Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const diagnostico = new GestaoDiagnostico(input.hub);
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f04Diagnostico: (mounted) => {
      registerGestaoDiagnosticoRoutes(mounted, diagnostico);
      mounted.get("/api/f04/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F04",
          port: GESTAO_F04_PORT,
          managementRoutesMounted: false,
          mcpGestaoMounted: false,
          actionIoHomologation: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoDiagnosticoErrorHandler);
  return { app, diagnostico };
}

export function gestaoF04MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}
