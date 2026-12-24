import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoDiagnostico } from "../../application/persona-v2/gestao-diagnostico.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const uuid = z.uuid();
const agentBody = z.strictObject({
  agentId: uuid,
});
const commandBody = z.strictObject({
  agentId: uuid,
  command: z.unknown(),
});
const discoverBody = z.strictObject({
  agentId: uuid,
  apiVersion: z.string().min(1).max(32).optional(),
});

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const token = match?.[1];
  if (!token) {
    throw new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      "00000000-0000-4000-8000-000000000004",
      "Sessão ausente.",
    );
  }
  return token;
};

export const registerGestaoDiagnosticoRoutes = (
  app: Express,
  diagnostico: GestaoDiagnostico,
): void => {
  app.get("/api/gestao/diagnostico/ping", (req, res, next) => {
    void diagnostico.probe(bearer(req), "conectividade").then((body) => res.json(body), next);
  });
  app.get("/api/gestao/diagnostico/live", (req, res, next) => {
    void diagnostico.probe(bearer(req), "processo").then((body) => res.json(body), next);
  });
  app.get("/api/gestao/diagnostico/redis", (req, res, next) => {
    void diagnostico.probe(bearer(req), "redis").then((body) => {
      res.status(body.httpStatus).json(body);
    }, next);
  });
  app.get("/api/gestao/diagnostico/ready", (req, res, next) => {
    void diagnostico.probe(bearer(req), "prontidao").then((body) => {
      res.status(body.httpStatus).json(body);
    }, next);
  });
  app.get("/api/gestao/diagnostico/saude", (req, res, next) => {
    void diagnostico.probe(bearer(req), "estado_geral").then((body) => {
      res.status(body.httpStatus).json(body);
    }, next);
  });
  app.post("/api/gestao/diagnostico/descobrir", (req, res, next) => {
    void (async () => {
      const payload = discoverBody.parse(req.body);
      const body = await diagnostico.discover(bearer(req), payload.agentId, payload.apiVersion);
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/diagnostico/saude-agente", (req, res, next) => {
    void (async () => {
      const payload = agentBody.parse(req.body);
      const body = await diagnostico.agentHealth(bearer(req), payload.agentId);
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/diagnostico/perfil-vivo", (req, res, next) => {
    void (async () => {
      const payload = agentBody.parse(req.body);
      const body = await diagnostico.liveProfile(bearer(req), payload.agentId);
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/diagnostico/comandos", (req, res, next) => {
    void (async () => {
      const payload = commandBody.parse(req.body);
      const body = await diagnostico.commands(bearer(req), payload);
      res.json(body);
    })().catch(next);
  });
};

export const gestaoDiagnosticoErrorHandler = (
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void => {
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
