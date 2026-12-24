import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoAcessoManutencao } from "../../application/persona-v2/gestao-acesso-manutencao.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const uuid = z.uuid();
const agentIdsSchema = z.array(uuid).min(1).max(100);
const leaveSchema = z.strictObject({
  agentId: uuid,
  attemptId: uuid,
});
const leaveManySchema = z.strictObject({
  agentIds: agentIdsSchema,
  attemptId: uuid,
});
const impactSchema = z.strictObject({
  agentIds: agentIdsSchema,
});
const conferirSchema = z.strictObject({
  attemptId: uuid,
});
const hubReadSchema = z.strictObject({
  agentId: uuid,
});
const hubWriteSchema = z.strictObject({
  agentId: uuid,
  clientToken: z.string().max(512).nullable(),
});
const fonteSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  technicalToken: z.string().min(1).max(512),
});
const replaceSchema = fonteSchema.extend({
  identityHash: z.string().min(8).max(128),
});
const deleteSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  confirmedSourceId: uuid,
});

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const tokenValue = match?.[1];
  if (!tokenValue) {
    throw new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      "00000000-0000-4000-8000-000000000002",
      "Sessão ausente.",
    );
  }
  return tokenValue;
};

export const registerGestaoAcessoManutencaoRoutes = (
  app: Express,
  input: { readonly manutencao: GestaoAcessoManutencao; readonly origin: string },
): void => {
  const { manutencao, origin } = input;

  app.use("/api/admin/acessos", (req, _res, next) => {
    const header = req.get("origin");
    if (header && header !== origin) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        "00000000-0000-4000-8000-000000000003",
        "Origem recusada.",
      );
    }
    next();
  });

  app.post("/api/admin/acessos/impacto", async (req, res) => {
    const payload = impactSchema.parse(req.body);
    const impact = await manutencao.impact(bearer(req), payload.agentIds);
    res.json({ impact });
  });

  app.post("/api/admin/acessos/sair", async (req, res) => {
    const payload = leaveSchema.parse(req.body);
    const result = await manutencao.leave(bearer(req), payload);
    res.json(result);
  });

  app.post("/api/admin/acessos/sair-lote", async (req, res) => {
    const payload = leaveManySchema.parse(req.body);
    const result = await manutencao.leaveMany(bearer(req), payload);
    res.json(result);
  });

  app.post("/api/admin/acessos/sair/conferir", (req, res) => {
    const payload = conferirSchema.parse(req.body);
    const result = manutencao.conferirLeave(bearer(req), payload.attemptId);
    res.json(result);
  });

  app.post("/api/admin/acessos/credencial-hub/consultar", async (req, res) => {
    const payload = hubReadSchema.parse(req.body);
    const result = await manutencao.readHubCredential(bearer(req), payload.agentId);
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  });

  app.put("/api/admin/acessos/credencial-hub", async (req, res) => {
    const payload = hubWriteSchema.parse(req.body);
    const result = await manutencao.writeHubCredential(
      bearer(req),
      payload.agentId,
      payload.clientToken,
    );
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  });

  app.get("/api/gestao/agentes/:agentId/clientes", async (req, res) => {
    const agentId = uuid.parse(req.params.agentId);
    const clients = await manutencao.listAgentClients(bearer(req), agentId);
    res.json({ clients });
  });

  app.post("/api/gestao/agentes/:agentId/clientes/:clientId/revogar", async (req, res) => {
    const agentId = uuid.parse(req.params.agentId);
    const clientId = uuid.parse(req.params.clientId);
    const result = await manutencao.revoke(bearer(req), { agentId, clientId });
    res.json(result);
  });

  app.post("/api/admin/personas/:personaId/fontes/:fonteId/rotacionar", async (req, res) => {
    const personaId = uuid.parse(req.params.personaId);
    const fonteId = uuid.parse(req.params.fonteId);
    const payload = fonteSchema.parse(req.body);
    const result = await manutencao.rotateFonte(bearer(req), {
      personaId,
      sourceId: fonteId,
      expectedVersion: payload.expectedVersion,
      technicalToken: payload.technicalToken,
    });
    res.json(result);
  });

  app.post("/api/admin/personas/:personaId/fontes/:fonteId/recuperar", async (req, res) => {
    const personaId = uuid.parse(req.params.personaId);
    const fonteId = uuid.parse(req.params.fonteId);
    const payload = fonteSchema.parse(req.body);
    const result = await manutencao.recoverFonte(bearer(req), {
      personaId,
      sourceId: fonteId,
      expectedVersion: payload.expectedVersion,
      technicalToken: payload.technicalToken,
    });
    res.json(result);
  });

  app.post("/api/admin/personas/:personaId/fontes/:fonteId/substituir", async (req, res) => {
    const personaId = uuid.parse(req.params.personaId);
    const fonteId = uuid.parse(req.params.fonteId);
    const payload = replaceSchema.parse(req.body);
    const result = await manutencao.replaceFonte(bearer(req), {
      personaId,
      sourceId: fonteId,
      expectedVersion: payload.expectedVersion,
      technicalToken: payload.technicalToken,
      identityHash: payload.identityHash,
    });
    res.json(result);
  });

  app.post("/api/admin/personas/:personaId/fontes/:fonteId/excluir", async (req, res) => {
    const personaId = uuid.parse(req.params.personaId);
    const fonteId = uuid.parse(req.params.fonteId);
    const payload = deleteSchema.parse(req.body);
    const result = await manutencao.deleteFonte(bearer(req), {
      personaId,
      sourceId: fonteId,
      expectedVersion: payload.expectedVersion,
      confirmedSourceId: payload.confirmedSourceId,
    });
    res.json(result);
  });
};

export const gestaoAcessoManutencaoErrorHandler = (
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
