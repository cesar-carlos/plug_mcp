import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoCatalogo } from "../../application/persona-v2/gestao-catalogo.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const scopeSchema = z.enum(["personal", "global"]).optional();
const pageSchema = z.coerce.number().int().min(1).optional();
const pageSizeSchema = z.coerce.number().int().min(1).max(100).optional();
const agentIdSchema = z.uuid();

const listQuerySchema = z.object({
  scope: scopeSchema,
  search: z.string().max(120).optional(),
  status: z.enum(["active", "inactive"]).optional(),
  page: pageSchema,
  pageSize: pageSizeSchema,
  cursor: z.string().min(8).max(2048).optional(),
});

const connectedQuerySchema = z.object({
  scope: scopeSchema,
  page: pageSchema,
  pageSize: pageSizeSchema,
});

const ownedQuerySchema = z.object({
  page: pageSchema,
  pageSize: pageSizeSchema,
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

export const registerGestaoCatalogoRoutes = (app: Express, catalogo: GestaoCatalogo): void => {
  app.get("/api/gestao/agentes", (req, res, next) => {
    void (async () => {
      const query = ownedQuerySchema.parse(req.query);
      const session = await catalogo.session(bearer(req));
      const body = await catalogo.listOwned(session, query.page ?? 1, query.pageSize ?? 20);
      res.json(body);
    })().catch(next);
  });

  app.get("/api/gestao/agentes/conectados", (req, res, next) => {
    void (async () => {
      const query = connectedQuerySchema.parse(req.query);
      const session = await catalogo.session(bearer(req));
      const body = await catalogo.listConnected(
        session,
        query.scope,
        query.page ?? 1,
        query.pageSize ?? 20,
      );
      res.json(body);
    })().catch(next);
  });

  app.get("/api/gestao/catalogo", (req, res, next) => {
    void (async () => {
      const query = listQuerySchema.parse(req.query);
      const session = await catalogo.session(bearer(req));
      const body = await catalogo.listCatalog(session, {
        ...(query.scope !== undefined ? { scope: query.scope } : {}),
        ...(query.search !== undefined ? { search: query.search } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.page !== undefined ? { page: query.page } : {}),
        ...(query.pageSize !== undefined ? { pageSize: query.pageSize } : {}),
        ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
      });
      res.json(body);
    })().catch(next);
  });

  app.get("/api/gestao/catalogo/:agentId", (req, res, next) => {
    void (async () => {
      const agentId = agentIdSchema.parse(req.params.agentId);
      const query = z.object({ scope: scopeSchema }).parse(req.query);
      const session = await catalogo.session(bearer(req));
      const body = await catalogo.getCatalog(session, agentId, query.scope);
      res.json({ agent: body });
    })().catch(next);
  });
};

export const gestaoCatalogoErrorHandler = (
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
