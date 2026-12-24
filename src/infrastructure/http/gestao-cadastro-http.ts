import { raw } from "express";
import { randomUUID } from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { GestaoCadastro } from "../../application/persona-v2/gestao-cadastro.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type { GestaoCadastroHubPort } from "../../domain/ports/gestao-cadastro.port.js";

const email = z.email().max(320);
const password = z.string().min(8).max(1024);
const token = z.string().min(16).max(128);

const clientRegisterSchema = z.strictObject({
  ownerEmail: email,
  email,
  password,
  name: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  mobile: z.string().min(8).max(32).optional(),
});

const clientRetrySchema = z.strictObject({
  ownerEmail: email,
  email,
  password: z.string().min(1).max(1024),
});

const userRegisterSchema = z.strictObject({
  email,
  password,
  celular: z.string().min(8).max(32).optional(),
});

const userRetrySchema = z.strictObject({
  email,
  password: z.string().min(1).max(1024),
});

const tokenBodySchema = z.strictObject({
  token,
  reason: z.string().trim().max(500).optional(),
});

const recoveryRequestSchema = z.strictObject({ email });
const recoveryResetSchema = z.strictObject({
  token,
  newPassword: password,
});

const readToken = (req: Request): string => {
  const query = req.query.token;
  return typeof query === "string" ? query : "";
};

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const tokenValue = match?.[1];
  if (!tokenValue) {
    throw new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      "00000000-0000-4000-8000-000000000001",
      "Sessão ausente.",
    );
  }
  return tokenValue;
};

export const registerGestaoCadastroRoutes = (
  app: Express,
  input: {
    readonly cadastro: GestaoCadastro;
    readonly hub: GestaoCadastroHubPort;
    readonly origin: string;
  },
): void => {
  const { cadastro, hub, origin } = input;

  app.use("/api/publico", (req, _res, next) => {
    const header = req.get("origin");
    if (header && header !== origin) {
      next(
        new GestaoFailure(
          "GESTAO_FORBIDDEN",
          403,
          "00000000-0000-4000-8000-000000000002",
          "Origem não registrada.",
        ),
      );
      return;
    }
    next();
  });

  app.post("/api/publico/cadastro/cliente", async (req, res) => {
    const body = clientRegisterSchema.parse(req.body);
    const result = await cadastro.registerClient(body);
    res.status(result.httpStatus).json(result);
  });
  app.get("/api/publico/cadastro/cliente/status", async (req, res) => {
    const result = await cadastro.pollClient(token.parse(readToken(req)));
    res.json(result);
  });
  app.post("/api/publico/cadastro/cliente/reenviar", async (req, res) => {
    const body = clientRetrySchema.parse(req.body);
    const result = await cadastro.retryClient(body);
    res.status(202).json(result);
  });
  const reviewClient = async (req: Request, res: Response): Promise<void> => {
    const result = await cadastro.reviewClient(token.parse(readToken(req)));
    res.json(result);
  };
  app.get("/api/publico/cadastro/cliente/revisao", (req, res, next) => {
    void reviewClient(req, res).catch(next);
  });
  app.get("/publico/cadastro/cliente/revisao", (req, res, next) => {
    void reviewClient(req, res).catch(next);
  });
  app.post("/api/publico/cadastro/cliente/aprovar", async (req, res) => {
    const body = tokenBodySchema.parse(req.body);
    const result = await cadastro.decideClient({ token: body.token, action: "approve" });
    res.json(result);
  });
  app.post("/api/publico/cadastro/cliente/recusar", async (req, res) => {
    const body = tokenBodySchema.parse(req.body);
    const result = await cadastro.decideClient({
      token: body.token,
      action: "reject",
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
    });
    res.json(result);
  });

  app.post("/api/publico/cadastro/user", async (req, res) => {
    const body = userRegisterSchema.parse(req.body);
    const result = await cadastro.registerUser(body);
    res.status(result.httpStatus).json(result);
  });
  app.get("/api/publico/cadastro/user/status", async (req, res) => {
    const result = await cadastro.pollUser(token.parse(readToken(req)));
    res.json(result);
  });
  app.post("/api/publico/cadastro/user/reenviar", async (req, res) => {
    const body = userRetrySchema.parse(req.body);
    const result = await cadastro.retryUser(body);
    res.status(202).json(result);
  });
  const reviewUser = async (req: Request, res: Response): Promise<void> => {
    const result = await cadastro.reviewUser(token.parse(readToken(req)));
    res.json(result);
  };
  app.get("/api/publico/cadastro/user/revisao", (req, res, next) => {
    void reviewUser(req, res).catch(next);
  });
  app.get("/publico/cadastro/user/revisao", (req, res, next) => {
    void reviewUser(req, res).catch(next);
  });
  app.post("/api/publico/cadastro/user/aprovar", async (req, res) => {
    const body = tokenBodySchema.parse(req.body);
    const result = await cadastro.decideUser({ token: body.token, action: "approve" });
    res.json(result);
  });
  app.post("/api/publico/cadastro/user/recusar", async (req, res) => {
    const body = tokenBodySchema.parse(req.body);
    const result = await cadastro.decideUser({
      token: body.token,
      action: "reject",
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
    });
    res.json(result);
  });

  app.post("/api/publico/recuperacao/cliente", async (req, res) => {
    const body = recoveryRequestSchema.parse(req.body);
    const result = await cadastro.requestClientRecovery(body.email);
    res.status(result.httpStatus).json({
      httpStatus: 202,
      message: "If the account exists, a password recovery email will be sent shortly.",
    });
  });
  app.get("/api/publico/recuperacao/cliente/status", async (req, res) => {
    const result = await cadastro.pollClientRecovery(token.parse(readToken(req)));
    res.json(result);
  });
  const reviewRecovery = async (req: Request, res: Response): Promise<void> => {
    const result = await cadastro.pollClientRecovery(token.parse(readToken(req)));
    res.json({ ...result, effectOnGet: false });
  };
  app.get("/api/publico/recuperacao/cliente/revisao", (req, res, next) => {
    void reviewRecovery(req, res).catch(next);
  });
  app.get("/publico/recuperacao/cliente/revisao", (req, res, next) => {
    void reviewRecovery(req, res).catch(next);
  });
  app.post("/api/publico/recuperacao/cliente/redefinir", async (req, res) => {
    const body = recoveryResetSchema.parse(req.body);
    await cadastro.resetClientRecovery(body.token, body.newPassword);
    res.status(204).end();
  });

  app.patch("/api/admin/perfil", async (req, res) => {
    const result = await hub.patchClientMe(bearer(req), jsonObject(req.body));
    res.status(result.status).json(result.body);
  });
  app.patch("/api/admin/senha", async (req, res) => {
    const result = await hub.changeClientPassword(bearer(req), jsonObject(req.body));
    res.status(result.status).end();
  });
  const thumbnailLimit = 2 * 1024 * 1024;
  app.post(
    "/api/admin/foto",
    raw({ type: "multipart/form-data", limit: thumbnailLimit + 16384, inflate: false }),
    async (req, res) => {
      const access = bearer(req);
      const invalid = () =>
        new GestaoFailure(
          "GESTAO_VALIDATION",
          400,
          randomUUID(),
          "Envie uma única imagem no campo thumbnail.",
        );
      if (!Buffer.isBuffer(req.body)) throw invalid();
      const form = await new Response(new Uint8Array(req.body), {
        headers: { "content-type": req.get("content-type") ?? "" },
      })
        .formData()
        .catch(() => {
          throw invalid();
        });
      const file = form.get("thumbnail");
      if (!file || typeof file === "string" || [...form.keys()].length !== 1 || !file.size)
        throw invalid();
      if (file.size > thumbnailLimit)
        throw new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), "Foto acima de 2 MiB.");
      const format = /^image\/(png|jpeg|gif|webp)$/.exec(file.type)?.[1];
      if (!format) throw invalid();
      const result = await hub.uploadClientThumbnail(
        access,
        Buffer.from(await file.arrayBuffer()),
        `thumbnail.${format}`,
      );
      res.status(result.status).json(result.body);
    },
  );
  app.get("/api/admin/agentes", async (req, res) => {
    const result = await hub.listClientAgents(bearer(req));
    res.status(result.status).json(result.body);
  });
  app.patch("/api/gestao/perfil", async (req, res) => {
    const result = await hub.patchUserMe(bearer(req), jsonObject(req.body));
    res.status(result.status).json(result.body);
  });
  app.patch("/api/gestao/senha", async (req, res) => {
    const result = await hub.changeUserPassword(bearer(req), jsonObject(req.body));
    res.status(result.status).end();
  });
  app.get("/api/gestao/clientes", async (req, res) => {
    const result = await hub.listOwnedClients(bearer(req));
    res.status(result.status).json(result.body);
  });
  app.get("/api/gestao/clientes/:clientId", async (req, res) => {
    const clientId = z.uuid().parse(req.params.clientId);
    const result = await hub.getOwnedClient(bearer(req), clientId);
    res.status(result.status).json(result.body);
  });
  app.post("/api/gestao/clientes/:clientId/aprovacao", async (req, res) => {
    const clientId = z.uuid().parse(req.params.clientId);
    const result = await hub.approveOwnedClientRegistration(bearer(req), clientId);
    res.status(result.status).json(result.body);
  });
  app.post("/api/gestao/clientes/:clientId/recusa", async (req, res) => {
    const clientId = z.uuid().parse(req.params.clientId);
    const payload = jsonObject(req.body);
    const reason = z.string().max(500).optional().parse(payload.reason);
    const result = await hub.rejectOwnedClientRegistration(bearer(req), clientId, reason);
    res.status(result.status).json(result.body);
  });
  app.patch("/api/gestao/clientes/:clientId/status", async (req, res) => {
    const clientId = z.uuid().parse(req.params.clientId);
    const status = z.enum(["active", "blocked"]).parse(jsonObject(req.body).status);
    const result = await hub.setOwnedClientStatus(bearer(req), clientId, status);
    res.status(result.status).json(result.body);
  });
};

const jsonObject = (value: unknown): Record<string, unknown> =>
  z.record(z.string(), z.unknown()).parse(value ?? {});

export const gestaoCadastroErrorHandler = (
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
