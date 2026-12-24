import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import {
  GestaoInstalacaoFailure,
  type GestaoInstalacao,
} from "../../application/persona-v2/gestao-instalacao.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const uuid = z.uuid();
const secret = z.string().regex(/^[a-f0-9]{64}$/);
const recoverSchema = z.strictObject({
  continuationId: uuid,
  password: z.string().min(1).max(200),
  expectedInstallationVersion: z.number().int().nonnegative().max(2147483646),
  installationId: uuid.optional(),
  installationSecret: secret.optional(),
  provisional: z.strictObject({ agentId: uuid, secret }).optional(),
});
const loginSchema = z.strictObject({
  email: z.email(),
  password: z.string().min(1).max(200),
  agentId: uuid,
  installationId: uuid.optional(),
  installationSecret: secret.optional(),
});
const profileSchema = z.strictObject({
  expectedProfileVersion: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(120),
});

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const token = match?.[1];
  if (!token) {
    throw new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      "00000000-0000-4000-8000-000000000010",
      "Sessão ausente.",
    );
  }
  return token;
};

export const registerGestaoInstalacaoRoutes = (
  app: Express,
  instalacao: GestaoInstalacao,
): void => {
  app.post("/api/gestao/agentes/:agentId/recuperacao/continuar", (req, res, next) => {
    void (async () => {
      const agentId = uuid.parse(req.params.agentId);
      const body = await instalacao.proposeContinuation(bearer(req), agentId);
      res.status(201).json(body);
    })().catch(next);
  });

  app.post("/api/gestao/agentes/:agentId/recuperar-instalacao", (req, res, next) => {
    void (async () => {
      const agentId = uuid.parse(req.params.agentId);
      const payload = recoverSchema.parse(req.body);
      const body = await instalacao.recover(bearer(req), agentId, payload);
      res.json(body);
    })().catch(next);
  });

  app.get("/api/gestao/agentes/:agentId/recuperacao/:continuationId", (req, res, next) => {
    void (async () => {
      const agentId = uuid.parse(req.params.agentId);
      const continuationId = uuid.parse(req.params.continuationId);
      const body = await instalacao.conferir(bearer(req), agentId, continuationId);
      res.json(body);
    })().catch(next);
  });

  app.post("/api/gestao/instalacao/login", (req, res, next) => {
    void (async () => {
      const payload = loginSchema.parse(req.body);
      const body = await instalacao.login(payload);
      res.json(body);
    })().catch(next);
  });

  app.get("/api/gestao/instalacao/:agentId/registro", (req, res, next) => {
    void (async () => {
      const agentId = uuid.parse(req.params.agentId);
      const body = await instalacao.readRegistro(bearer(req), agentId);
      res.json(body);
    })().catch(next);
  });

  app.patch("/api/gestao/instalacao/:agentId/perfil", (req, res, next) => {
    void (async () => {
      const agentId = uuid.parse(req.params.agentId);
      const payload = profileSchema.parse(req.body);
      const body = await instalacao.patchPerfil(bearer(req), agentId, payload);
      res.json(body);
    })().catch(next);
  });
};

export const gestaoInstalacaoErrorHandler = (
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void => {
  if (error instanceof GestaoInstalacaoFailure) {
    res.status(error.httpStatus).json({
      error: {
        ...error.toErro(),
        message: error.message,
        ...(error.motivo !== undefined ? { motivo: error.motivo } : {}),
      },
    });
    return;
  }
  if (error instanceof GestaoFailure) {
    res.status(error.httpStatus).json({ error: { ...error.toErro(), message: error.message } });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({
      error: {
        code: "GESTAO_VALIDATION",
        httpStatus: 400,
        retry: false,
        message: "Pedido inválido.",
      },
    });
    return;
  }
  next(error);
};
