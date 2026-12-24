import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoAcoes } from "../../application/persona-v2/gestao-acoes.js";
import {
  GESTAO_F07_CATALOG_PAGE_MAX,
  GESTAO_F07_INPUT_BLOCK_BYTES,
  GESTAO_F07_OUTPUT_PAGE_BYTES,
} from "../../domain/persona-v2/gestao/acoes.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const uuid = z.uuid();
const discoverBody = z.strictObject({
  agentId: uuid,
  apiVersion: z.string().min(1).max(32).optional(),
});
const commandBody = z.strictObject({
  agentId: uuid,
  command: z.unknown(),
});
const runBody = z.strictObject({
  agentId: uuid,
  action_id: z.string().min(1).max(128),
  idempotency_key: z.string().min(1).max(128),
  trigger_id: z.string().min(1).max(128).optional(),
  io: z.unknown().optional(),
});
const executionBody = z.strictObject({
  agentId: uuid,
  execution_id: uuid,
});
const catalogBody = z.strictObject({
  agentId: uuid,
  page_size: z.number().int().min(1).max(GESTAO_F07_CATALOG_PAGE_MAX).optional(),
  cursor: z.string().min(1).max(128).optional(),
});
const findBody = z.strictObject({
  agentId: uuid,
  action_id: z.string().min(1).max(128),
  idempotency_key: z.string().min(1).max(128),
});
const inputBody = z.strictObject({
  agentId: uuid,
  execution_id: uuid,
  message_id: z.string().min(1).max(128),
  sequence: z.number().int().min(0),
  data_base64: z
    .string()
    .min(1)
    .max(GESTAO_F07_INPUT_BLOCK_BYTES * 2),
});
const closeBody = z.strictObject({
  agentId: uuid,
  execution_id: uuid,
  message_id: z.string().min(1).max(128),
  sequence: z.number().int().min(0),
});
const inputStatusBody = z.strictObject({
  agentId: uuid,
  execution_id: uuid,
  message_id: z.string().min(1).max(128),
});
const readBody = z.strictObject({
  agentId: uuid,
  execution_id: uuid,
  after_sequence: z.number().int().min(0),
  max_bytes: z.number().int().min(GESTAO_F07_INPUT_BLOCK_BYTES).max(GESTAO_F07_OUTPUT_PAGE_BYTES),
  wait_ms: z.number().int().min(0).max(20000).optional(),
});

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const token = match?.[1];
  if (!token) {
    throw new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      "00000000-0000-4000-8000-000000000007",
      "Sessão ausente.",
    );
  }
  return token;
};

export const registerGestaoAcoesRoutes = (app: Express, acoes: GestaoAcoes): void => {
  app.post("/api/gestao/acoes/descobrir", (req, res, next) => {
    void (async () => {
      const payload = discoverBody.parse(req.body);
      const body = await acoes.discover(bearer(req), payload.agentId, payload.apiVersion);
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/catalogo", (req, res, next) => {
    void (async () => {
      const payload = catalogBody.parse(req.body);
      const body = await acoes.listAvailable(bearer(req), payload.agentId, payload);
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/validar", (req, res, next) => {
    void (async () => {
      const payload = runBody.parse(req.body);
      const body = await acoes.validateRun(bearer(req), payload.agentId, {
        action_id: payload.action_id,
        idempotency_key: payload.idempotency_key,
        ...(payload.trigger_id ? { trigger_id: payload.trigger_id } : {}),
        ...(payload.io !== undefined ? { io: payload.io } : {}),
      });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/executar", (req, res, next) => {
    void (async () => {
      const payload = runBody.parse(req.body);
      const body = await acoes.run(bearer(req), payload.agentId, {
        action_id: payload.action_id,
        idempotency_key: payload.idempotency_key,
        ...(payload.trigger_id ? { trigger_id: payload.trigger_id } : {}),
        ...(payload.io !== undefined ? { io: payload.io } : {}),
      });
      res.status(body.executionProven ? 200 : 503).json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/acompanhar", (req, res, next) => {
    void (async () => {
      const payload = executionBody.parse(req.body);
      const body = await acoes.getExecution(bearer(req), payload.agentId, payload.execution_id);
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/cancelar", (req, res, next) => {
    void (async () => {
      const payload = executionBody.parse(req.body);
      const body = await acoes.cancel(bearer(req), payload.agentId, payload.execution_id);
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/conciliar", (req, res, next) => {
    void (async () => {
      const payload = findBody.parse(req.body);
      const body = await acoes.findExecution(bearer(req), payload.agentId, {
        action_id: payload.action_id,
        idempotency_key: payload.idempotency_key,
      });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/entrada", (req, res, next) => {
    void (async () => {
      const payload = inputBody.parse(req.body);
      const body = await acoes.sendInput(bearer(req), payload.agentId, { ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/fechar-entrada", (req, res, next) => {
    void (async () => {
      const payload = closeBody.parse(req.body);
      const body = await acoes.closeInput(bearer(req), payload.agentId, { ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/estado-entrada", (req, res, next) => {
    void (async () => {
      const payload = inputStatusBody.parse(req.body);
      const body = await acoes.getInputStatus(bearer(req), payload.agentId, { ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/saida", (req, res, next) => {
    void (async () => {
      const payload = readBody.parse(req.body);
      const body = await acoes.readIo(bearer(req), payload.agentId, { ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/acoes/comandos", (req, res, next) => {
    void (async () => {
      const payload = commandBody.parse(req.body);
      const body = await acoes.commands(bearer(req), payload);
      res.json(body);
    })().catch(next);
  });
};

export const gestaoAcoesErrorHandler = (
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
