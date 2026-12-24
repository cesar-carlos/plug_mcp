import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoAdmin } from "../../application/persona-v2/gestao-admin.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const pageSchema = z.coerce.number().int().min(1).optional();
const pageSizeSchema = z.coerce.number().int().min(1).max(100).optional();
const uuidSchema = z.uuid();

const listQuerySchema = z.object({
  search: z.string().max(120).optional(),
  status: z.enum(["active", "inactive"]).optional(),
  page: pageSchema,
  pageSize: pageSizeSchema,
  cursor: z.string().min(8).max(2048).optional(),
});

const confirmSchema = z.strictObject({
  reviewId: uuidSchema,
});

const statusBodySchema = z.strictObject({
  status: z.enum(["active", "blocked"]),
  reviewId: uuidSchema.optional(),
});

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const token = match?.[1];
  if (!token) {
    throw new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      "00000000-0000-4000-8000-000000000001",
      "Sessão ausente.",
    );
  }
  return token;
};

const wantsPrometheus = (req: Request): boolean => {
  const accept = req.get("accept") ?? "";
  const format = typeof req.query.format === "string" ? req.query.format : "";
  return format === "prometheus" || accept.includes("text/plain");
};

export const registerGestaoAdminRoutes = (app: Express, admin: GestaoAdmin): void => {
  app.get("/api/gestao/usuarios/:userId/agentes", (req, res, next) => {
    void (async () => {
      const userId = uuidSchema.parse(req.params.userId);
      const query = listQuerySchema.parse(req.query);
      const session = await admin.session(bearer(req));
      const body = await admin.listUserAgents(session, userId, {
        ...(query.search !== undefined ? { search: query.search } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.page !== undefined ? { page: query.page } : {}),
        ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
        ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
      });
      res.json(body);
    })().catch(next);
  });

  app.get("/api/gestao/catalogo/:agentId/impacto", (req, res, next) => {
    void (async () => {
      const agentId = uuidSchema.parse(req.params.agentId);
      const session = await admin.session(bearer(req));
      const body = await admin.previewDeactivate(session, agentId);
      res.json(body);
    })().catch(next);
  });

  app.post("/api/gestao/catalogo/:agentId/desativar", (req, res, next) => {
    void (async () => {
      const agentId = uuidSchema.parse(req.params.agentId);
      const body = confirmSchema.parse(req.body);
      const session = await admin.session(bearer(req));
      const impact = await admin.confirmDeactivate(session, agentId, body.reviewId);
      res.json({ agent: { agentId, status: "inactive" }, impact });
    })().catch(next);
  });

  app.post("/api/gestao/usuarios/:id/status/previa", (req, res, next) => {
    void (async () => {
      const userId = uuidSchema.parse(req.params.id);
      const body = z.strictObject({ status: z.enum(["active", "blocked"]) }).parse(req.body);
      const session = await admin.session(bearer(req));
      const preview = await admin.previewUserStatus(session, userId, body.status);
      res.json(preview);
    })().catch(next);
  });

  app.post("/api/gestao/usuarios/:id/status", (req, res, next) => {
    void (async () => {
      const userId = uuidSchema.parse(req.params.id);
      const body = statusBodySchema.parse(req.body);
      const session = await admin.session(bearer(req));
      if (body.reviewId === undefined) {
        throw new GestaoFailure(
          "GESTAO_VALIDATION",
          400,
          "00000000-0000-4000-8000-000000000002",
          "Confirmação exige revisão.",
        );
      }
      const result = await admin.confirmUserStatus(session, userId, body.status, body.reviewId);
      res.json({ user: { id: userId, status: result.status } });
    })().catch(next);
  });

  app.get("/api/gestao/metricas", (req, res, next) => {
    void (async () => {
      const session = await admin.session(bearer(req));
      if (wantsPrometheus(req)) {
        const text = await admin.metricsPrometheus(session);
        res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.status(200).send(text);
        return;
      }
      const summary = await admin.metricsSummary(session);
      res.json(summary);
    })().catch(next);
  });
};

export const gestaoAdminErrorHandler = (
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
