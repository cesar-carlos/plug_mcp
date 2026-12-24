import express, { type Express } from "express";
import helmet from "helmet";
import { GestaoAcessoManutencao } from "../application/persona-v2/gestao-acesso-manutencao.js";
import { ADMIN_JSON_BYTES } from "../domain/persona-v2/admin-request-limits.js";
import type {
  GestaoAcessoSessionPort,
  GestaoFonteManutencaoStore,
  GestaoH02AccessWriterPort,
  GestaoHubCredentialPort,
  GestaoM04FonteVerifyPort,
} from "../domain/ports/gestao-acesso-manutencao.port.js";
import {
  gestaoAcessoManutencaoErrorHandler,
  registerGestaoAcessoManutencaoRoutes,
} from "../infrastructure/http/gestao-acesso-manutencao-http.js";
import { registerGestaoModules } from "./gestao-registration.js";

export const GESTAO_F02_PORT = 5308 as const;

export interface GestaoF02ComposeInput {
  readonly publicBaseUrl: string;
  readonly sessions: GestaoAcessoSessionPort;
  readonly cycle: GestaoH02AccessWriterPort;
  readonly hubCredential: GestaoHubCredentialPort;
  readonly m04: GestaoM04FonteVerifyPort;
  readonly fontes: GestaoFonteManutencaoStore;
}

export interface GestaoF02Runtime {
  readonly app: Express;
  readonly manutencao: GestaoAcessoManutencao;
}

/**
 * Isolated HTTP compose for F02. Production compose-persona-v2 does not call this
 * and does not mount /management/* or gestão hooks.
 */
export function createGestaoF02App(input: GestaoF02ComposeInput): GestaoF02Runtime {
  const origin = new URL(input.publicBaseUrl).origin;
  const manutencao = new GestaoAcessoManutencao(
    input.sessions,
    input.cycle,
    input.hubCredential,
    input.m04,
    input.fontes,
  );
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: ADMIN_JSON_BYTES }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  registerGestaoModules(app, {
    f02AcessoManutencao: (mounted) => {
      registerGestaoAcessoManutencaoRoutes(mounted, { manutencao, origin });
      mounted.get("/api/f02/health", (_req, res) => {
        res.json({
          isolated: true,
          task: "F02",
          port: GESTAO_F02_PORT,
          managementRoutesMounted: false,
          origin,
        });
      });
    },
  });

  app.use(gestaoAcessoManutencaoErrorHandler);
  return { app, manutencao };
}

export function gestaoF02MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => (layer.route?.path ?? "").includes("/management/"));
}
