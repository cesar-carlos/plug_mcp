import type { Express, NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { GestaoEventos } from "../../application/persona-v2/gestao-eventos.js";
import type { GestaoEventoConteudo } from "../../domain/persona-v2/gestao/eventos.js";
import {
  GESTAO_F06_JSON_BYTES,
  GESTAO_F06_MULTIPART_MAX_BYTES,
} from "../../domain/persona-v2/gestao/eventos.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import { parseGestaoEventMultipart } from "./gestao-eventos-multipart.js";

const uuid = z.uuid();
const confirmSchema = z.strictObject({
  reviewId: uuid,
  attemptId: uuid,
});
const conferirSchema = z.strictObject({
  attemptId: uuid,
});
const eventBodySchema = z.strictObject({
  eventName: z.string().min(1).max(128),
  payload: z.unknown().refine((value) => value !== undefined, "payload is required"),
});

interface GestaoEventRequest extends Request {
  gestaoRawMultipart?: Buffer;
  gestaoUploadCancelled?: boolean;
}

const bearer = (req: Request): string => {
  const header = req.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const tokenValue = match?.[1];
  if (!tokenValue) {
    throw new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), "Sessão ausente.");
  }
  return tokenValue;
};

const idempotencyKey = (req: Request): string | undefined => {
  const raw = req.get("Idempotency-Key");
  if (raw === undefined) {
    return undefined;
  }
  const key = raw.trim();
  if (key === "") {
    throw new GestaoFailure(
      "GESTAO_VALIDATION",
      400,
      randomUUID(),
      "Idempotency-Key não pode ser vazio.",
    );
  }
  if (key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "Idempotency-Key inválida.");
  }
  return key;
};

const limitMessage = (): string =>
  "O evento excede o limite desta rota. Reduza o JSON ou os anexos. Campos não sensíveis foram preservados na prévia vigente. Nenhum evento foi emitido.";

const jsonContent = (req: Request): GestaoEventoConteudo => {
  const parsed = eventBodySchema.parse(req.body);
  return { eventName: parsed.eventName, payload: parsed.payload, attachments: [] };
};

const multipartContent = (req: GestaoEventRequest): GestaoEventoConteudo => {
  if (req.gestaoUploadCancelled === true) {
    throw new GestaoFailure(
      "GESTAO_VALIDATION",
      400,
      randomUUID(),
      "Upload cancelado. Temporários descartados. Nenhum evento foi emitido.",
    );
  }
  const raw = req.gestaoRawMultipart;
  if (raw === undefined) {
    throw new GestaoFailure(
      "GESTAO_VALIDATION",
      400,
      randomUUID(),
      "multipart ausente. Nenhum evento foi emitido.",
    );
  }
  const parsed = parseGestaoEventMultipart(req.get("content-type") ?? "", raw);
  let eventUnknown: unknown;
  try {
    eventUnknown = JSON.parse(parsed.eventJson) as unknown;
  } catch {
    throw new GestaoFailure(
      "GESTAO_VALIDATION",
      400,
      randomUUID(),
      "multipart field 'event' must contain valid JSON",
    );
  }
  const event = eventBodySchema.parse(eventUnknown);
  return {
    eventName: event.eventName,
    payload: event.payload,
    attachments: parsed.files,
  };
};

const readContent = (req: GestaoEventRequest): GestaoEventoConteudo => {
  const type = (req.get("content-type") ?? "").toLowerCase();
  if (type.includes("multipart/form-data")) {
    return multipartContent(req);
  }
  return jsonContent(req);
};

export const collectGestaoEventBody = (
  req: GestaoEventRequest,
  _res: Response,
  next: NextFunction,
): void => {
  const type = (req.get("content-type") ?? "").toLowerCase();
  if (!type.includes("multipart/form-data")) {
    next();
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let settled = false;
  const fail = (error: GestaoFailure): void => {
    if (settled) {
      return;
    }
    settled = true;
    req.unpipe();
    req.resume();
    next(error);
  };
  req.on("data", (chunk: Buffer) => {
    if (settled) {
      return;
    }
    size += chunk.length;
    if (size > GESTAO_F06_MULTIPART_MAX_BYTES) {
      fail(new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), limitMessage()));
      return;
    }
    chunks.push(chunk);
  });
  req.on("aborted", () => {
    req.gestaoUploadCancelled = true;
    chunks.length = 0;
    fail(
      new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "Upload cancelado. Temporários descartados. Nenhum evento foi emitido.",
      ),
    );
  });
  req.on("end", () => {
    if (settled) {
      return;
    }
    settled = true;
    req.gestaoRawMultipart = Buffer.concat(chunks);
    next();
  });
  req.on("error", () => {
    fail(
      new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "Upload interrompido. Temporários descartados. Nenhum evento foi emitido.",
      ),
    );
  });
};

export const registerGestaoEventosRoutes = (
  app: Express,
  input: { readonly eventos: GestaoEventos; readonly origin: string },
): void => {
  const { eventos, origin } = input;

  app.use("/api/admin/eventos", (req, _res, next) => {
    const header = req.get("origin");
    if (header && header !== origin) {
      next(new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Origem recusada."));
      return;
    }
    next();
  });

  app.post("/api/admin/eventos/previa", collectGestaoEventBody, (req, res, next) => {
    void (async () => {
      const previa = await eventos.preview(bearer(req), readContent(req));
      res.json(previa);
    })().catch(next);
  });

  app.get("/api/admin/eventos/previa/:reviewId", (req, res, next) => {
    try {
      const reviewId = uuid.parse(req.params.reviewId);
      const previa = eventos.readReview(bearer(req), reviewId);
      res.json(previa);
    } catch (error: unknown) {
      next(error);
    }
  });

  app.post("/api/admin/eventos/publicar", (req, res, next) => {
    void (async () => {
      const payload = confirmSchema.parse(req.body);
      const key = idempotencyKey(req);
      const result = await eventos.confirm(bearer(req), {
        reviewId: payload.reviewId,
        attemptId: payload.attemptId,
        ...(key !== undefined ? { idempotencyKey: key } : {}),
      });
      res.status(202).json(result);
    })().catch(next);
  });

  app.post("/api/admin/eventos/conferir", (req, res, next) => {
    try {
      const payload = conferirSchema.parse(req.body);
      const result = eventos.conferir(bearer(req), payload.attemptId);
      res.json(result);
    } catch (error: unknown) {
      next(error);
    }
  });
};

export const gestaoEventosErrorHandler = (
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
        message: "Pedido inválido. Nenhum evento foi emitido.",
      },
    });
    return;
  }
  if (isEntityTooLarge(error)) {
    res.status(413).json({
      error: {
        code: "GESTAO_LIMIT_EXCEEDED",
        httpStatus: 413,
        retry: false,
        supportId: randomUUID(),
        message: limitMessage(),
        maxJsonBytes: GESTAO_F06_JSON_BYTES,
      },
    });
    return;
  }
  next(error);
};

const isEntityTooLarge = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const record = error as { type?: unknown; status?: unknown; statusCode?: unknown };
  return record.type === "entity.too.large" || record.status === 413 || record.statusCode === 413;
};
