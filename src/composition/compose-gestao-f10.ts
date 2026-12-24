import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoInstalacao } from "../application/persona-v2/gestao-instalacao.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import type { GestaoF10Clock } from "../domain/persona-v2/gestao/instalacao.js";
import type { GestaoInstalacaoHubPort } from "../domain/ports/gestao-instalacao.port.js";
import {
  gestaoInstalacaoErrorHandler,
  registerGestaoInstalacaoRoutes,
} from "../infrastructure/http/gestao-instalacao-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export const GESTAO_F10_PORT = 5398 as const;

export interface GestaoF10ComposeInput {
  readonly publicBaseUrl: string;
  readonly hub: GestaoInstalacaoHubPort;
  readonly clock?: GestaoF10Clock;
}

export interface GestaoF10Runtime {
  readonly app: Express;
  readonly instalacao: GestaoInstalacao;
}

/**
 * Isolated HTTP compose for F10. Production compose-persona-v2 does not call this
 * and does not mount /management/*, /mcp/gestao or F02 source recover.
 */
export function createGestaoF10App(input: GestaoF10ComposeInput): GestaoF10Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const instalacao = new GestaoInstalacao(input.hub, input.clock);
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f10Instalacao: (mounted) => {
      registerGestaoInstalacaoRoutes(mounted, instalacao);
      mounted.get("/api/f10/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F10",
          port: GESTAO_F10_PORT,
          managementRoutesMounted: false,
          mcpGestaoMounted: false,
          f03ProductionCatalog: false,
          f09AdminGlobal: false,
          liveSocketF04: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoInstalacaoErrorHandler);
  return { app, instalacao };
}

export function gestaoF10MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => {
    const path = layer.route?.path ?? "";
    return path.includes("/management/") || path.includes("/mcp/gestao");
  });
}
