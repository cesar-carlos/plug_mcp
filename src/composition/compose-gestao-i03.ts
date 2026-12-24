import express, { type Express } from "express";
import helmet from "helmet";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import { I03_ISOLATED_CAPABILITIES } from "../application/persona-v2/gestao/i03-capabilities.js";
import { i03UpdateReturnReport } from "../application/persona-v2/gestao/i03-update-return.js";
import { reconcileCoverage } from "../application/persona-v2/gestao/reconcile-coverage.js";
import {
  gestaoI03ErrorHandler,
  registerGestaoI03Routes,
} from "../infrastructure/http/gestao-i03-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export const GESTAO_I03_PORT = 5408 as const;

export interface GestaoI03ComposeInput {
  readonly publicBaseUrl: string;
  readonly root: string;
}

export interface GestaoI03Runtime {
  readonly app: Express;
}

/**
 * Isolated HTTP compose for I03. Production compose-persona-v2 only passes
 * PRODUCTION_GESTAO_HOOKS = {} and does not call this function.
 */
export function createGestaoI03App(input: GestaoI03ComposeInput): GestaoI03Runtime {
  const coverage = reconcileCoverage(input.root);
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    i03Coverage: (mounted) => {
      registerGestaoI03Routes(mounted, {
        publicBaseUrl: input.publicBaseUrl,
        port: GESTAO_I03_PORT,
        coverage,
        capabilities: I03_ISOLATED_CAPABILITIES,
        updateReturn: i03UpdateReturnReport(),
      });
    },
  });

  app.use(gestaoI03ErrorHandler);
  return { app };
}

export function gestaoI03MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}

export function gestaoI03MountsCoverage(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => (layer.route?.path ?? "").startsWith("/api/i03/"));
}
