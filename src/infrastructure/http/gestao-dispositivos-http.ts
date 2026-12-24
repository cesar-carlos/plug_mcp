import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoDispositivos } from "../../application/persona-v2/gestao-dispositivos.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

const uuid = z.uuid();
const agentIdsSchema = z.array(uuid).min(1).max(100);
const issueSchema = z.strictObject({ agentIds: agentIdsSchema });
const subscribeSchema = z.strictObject({
  consent: z.literal(true),
  endpoint: z.url().max(2048),
  keys: z.strictObject({
    p256dh: z.string().min(1).max(128),
    auth: z.string().min(1).max(64),
  }),
});
const openSchema = z.strictObject({
  eventId: z.string().min(1).max(128),
  type: z.enum(["access-approved", "access-revoked"]),
  clientId: uuid.optional(),
});
const trocaSchema = z.strictObject({
  installationId: uuid,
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

export const registerGestaoDispositivosRoutes = (
  app: Express,
  input: { readonly dispositivos: GestaoDispositivos; readonly origin: string },
): void => {
  const { dispositivos, origin } = input;

  app.use("/api/admin/dispositivos", (req, _res, next) => {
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

  app.post("/api/admin/dispositivos/leitura-local", async (req, res) => {
    const payload = issueSchema.parse(req.body);
    const result = await dispositivos.issueLocalRead(bearer(req), payload.agentIds);
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  });

  app.get("/api/admin/dispositivos/leitura-local", (req, res) => {
    const result = dispositivos.readLocalSnapshot(bearer(req));
    res.setHeader("Cache-Control", "no-store");
    if (result.kind === "ausente") {
      res.status(404).json({
        error: {
          code: "GESTAO_OUTCOME_UNKNOWN",
          httpStatus: 404,
          retry: false,
          message: "Não há leitura local nesta sessão.",
        },
      });
      return;
    }
    if (result.kind === "expirada") {
      res.status(403).json({
        error: {
          code: "GESTAO_FORBIDDEN",
          httpStatus: 403,
          retry: false,
          message: "A autorização local expirou. Nenhum efeito offline.",
          expiredAt: result.expiredAt,
        },
      });
      return;
    }
    res.json(result);
  });

  app.post("/api/admin/dispositivos/consulta", (req, _res) => {
    dispositivos.refuseTrafficOrEffect(bearer(req));
  });

  app.post("/api/admin/dispositivos/efeito", (req, _res) => {
    dispositivos.refuseTrafficOrEffect(bearer(req));
  });

  app.get("/api/admin/dispositivos/push-key", (req, res) => {
    const result = dispositivos.pushKey(bearer(req));
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  });

  app.put("/api/admin/dispositivos/inscricoes/:installationId", async (req, res) => {
    const installationId = uuid.parse(req.params.installationId);
    const payload = subscribeSchema.parse(req.body);
    await dispositivos.subscribe(bearer(req), {
      installationId,
      consent: payload.consent,
      endpoint: payload.endpoint,
      p256dh: payload.keys.p256dh,
      auth: payload.keys.auth,
    });
    res.setHeader("Cache-Control", "no-store");
    res.status(204).end();
  });

  app.delete("/api/admin/dispositivos/inscricoes/:installationId", async (req, res) => {
    const installationId = uuid.parse(req.params.installationId);
    await dispositivos.unsubscribe(bearer(req), installationId);
    res.setHeader("Cache-Control", "no-store");
    res.status(204).end();
  });

  app.post("/api/admin/dispositivos/notificacao/abrir", (req, res) => {
    const payload = openSchema.parse(req.body);
    const result = dispositivos.openNotification(bearer(req), payload);
    res.json(result);
  });

  app.post("/api/admin/dispositivos/conta/trocar", async (req, res) => {
    const payload = trocaSchema.parse(req.body);
    const result = await dispositivos.invalidateOnAccountChange(
      bearer(req),
      payload.installationId,
    );
    res.json(result);
  });
};

export const gestaoDispositivosErrorHandler = (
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
