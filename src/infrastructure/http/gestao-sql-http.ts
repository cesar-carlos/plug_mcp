import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoSql } from "../../application/persona-v2/gestao-sql.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const uuid = z.uuid();
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const inspectBody = z.strictObject({
  agentId: uuid,
  sourceId: uuid,
  publicationId: uuid,
});
const executeBody = z
  .object({
    agentId: uuid,
    sourceId: uuid,
    publicationId: uuid,
    params: z.record(z.string(), z.unknown()).default({}),
    sql: z.unknown().optional(),
  })
  .strict();
const batchPreviewBody = z.strictObject({
  agentId: uuid,
  sourceId: uuid,
  publicationIds: z.array(uuid).min(1).max(32),
});
const batchConfirmBody = z.strictObject({
  reviewId: uuid,
  publicationIds: z.array(uuid).min(1).max(32),
});
const importBody = z
  .object({
    agentId: uuid,
    sourceId: uuid,
    publicationId: uuid,
    attemptId: uuid,
    atomicityProven: z.boolean().optional(),
    sql: z.unknown().optional(),
  })
  .strict();
const cancelQueryBody = z.strictObject({
  agentId: uuid,
  executionId: z.string().min(1).max(200),
});
const operationExecuteBody = z.strictObject({
  agentId: uuid,
  sourceId: uuid,
  operationId: uuid,
  fingerprint,
  approvalId: uuid,
});
const operationRefBody = z.strictObject({
  operationId: uuid,
  fingerprint,
});

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const token = match?.[1];
  if (!token) {
    throw new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      "00000000-0000-4000-8000-000000000008",
      "Sessão ausente.",
    );
  }
  return token;
};

export const registerGestaoSqlRoutes = (app: Express, sql: GestaoSql): void => {
  app.post("/api/gestao/sql/inspecionar", (req, res, next) => {
    void (async () => {
      const payload = inspectBody.parse(req.body);
      const body = await sql.inspect({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/consultar", (req, res, next) => {
    void (async () => {
      const payload = executeBody.parse(req.body);
      const body = await sql.execute({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/lote/previa", (req, res, next) => {
    void (async () => {
      const payload = batchPreviewBody.parse(req.body);
      const body = await sql.previewBatch({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/lote", (req, res, next) => {
    void (async () => {
      const payload = batchConfirmBody.parse(req.body);
      const body = await sql.confirmBatch({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/importar", (req, res, next) => {
    void (async () => {
      const payload = importBody.parse(req.body);
      const body = await sql.importRows({ accessToken: bearer(req), ...payload });
      res.status(503).json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/cancelar", (req, res, next) => {
    void (async () => {
      const payload = cancelQueryBody.parse(req.body);
      const body = await sql.cancelQuery({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/operacao/executar", (req, res, next) => {
    void (async () => {
      const payload = operationExecuteBody.parse(req.body);
      const body = await sql.executeOperation({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/operacao/comprovante", (req, res, next) => {
    void (async () => {
      const payload = operationRefBody.parse(req.body);
      const body = await sql.getOperation({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
  app.post("/api/gestao/sql/operacao/cancelar", (req, res, next) => {
    void (async () => {
      const payload = operationRefBody.parse(req.body);
      const body = await sql.cancelOperation({ accessToken: bearer(req), ...payload });
      res.json(body);
    })().catch(next);
  });
};

export const gestaoSqlErrorHandler = (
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
        message: "Pedido inválido. Nenhum SQL foi enviado.",
      },
    });
    return;
  }
  next(error);
};
