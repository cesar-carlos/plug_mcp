import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoCadastro } from "../application/persona-v2/gestao-cadastro.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import type { GestaoCadastroHubPort } from "../domain/ports/gestao-cadastro.port.js";
import {
  gestaoCadastroErrorHandler,
  registerGestaoCadastroRoutes,
} from "../infrastructure/http/gestao-cadastro-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export interface GestaoF01ComposeInput {
  readonly publicBaseUrl: string;
  readonly hub: GestaoCadastroHubPort;
  readonly now?: () => Date;
}

export interface GestaoF01Runtime {
  readonly app: Express;
  readonly cadastro: GestaoCadastro;
}

/**
 * Isolated HTTP compose for F01. Production compose-persona-v2 does not call this
 * and does not mount /management/* or gestão hooks.
 */
export function createGestaoF01App(input: GestaoF01ComposeInput): GestaoF01Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const cadastro = new GestaoCadastro(input.hub, input.now ?? (() => new Date()));
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f01CadastroPublico: (mounted) => {
      registerGestaoCadastroRoutes(mounted, { cadastro, hub: input.hub, origin });
      mounted.get("/api/f01/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F01",
          port: 5298,
          managementRoutesMounted: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoCadastroErrorHandler);
  return { app, cadastro };
}

export function gestaoF01MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => (layer.route?.path ?? "").includes("/management/"));
}
