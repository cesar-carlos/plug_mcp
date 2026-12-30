import { randomUUID } from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type { GestaoPedidos } from "../../application/persona-v2/gestao-pedidos.js";
import type { OwnerReadTokens } from "../../application/persona-v2/gestao-owner-read-tokens.js";
import type { GestaoOAuth } from "../../application/persona-v2/gestao-oauth.js";
import { GESTAO_PEDIDOS_PATHS } from "../../application/persona-v2/gestao-pedidos-rotas.js";

const uuid = z.uuid();
const opaque = z.string().min(1).max(128);

export interface GestaoPedidosHttpInput {
  readonly ownerReads?: Pick<OwnerReadTokens, "verifyReview">;
  readonly oauth?: GestaoOAuth;
  readonly pedidos: GestaoPedidos;
  readonly session: (cookie: string | undefined, perfil: "cliente" | "gestao") => string;
}

const requestIntentSchema = z.strictObject({
  attemptId: uuid,
  accountRef: opaque,
  agentId: uuid,
  agentIds: z.array(uuid).max(100).optional(),
  action: z.enum(["request", "resend", "reopen"]),
  requestId: uuid.nullable(),
  expectedRevision: z.number().int().positive().nullable(),
  expectedStatus: z.enum(["pending", "approved", "rejected", "expired", "revoked"]).optional(),
  publicRoundRef: z.string().min(1).max(128).optional(),
});

const decisionIntentSchema = z.strictObject({
  review: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,2048}$/)
    .optional(),
  attemptId: uuid,
  requestId: uuid,
  expectedRevision: z.number().int().positive(),
  decision: z.enum(["approve", "reject"]),
  publicRoundRef: z.string().min(1).max(128).optional(),
});

const publicDecisionSchema = z.strictObject({
  handle: opaque,
  attemptId: uuid,
  requestId: uuid,
  expectedRevision: z.number().int().positive(),
  decision: z.enum(["approve", "reject"]),
  publicRoundRef: z.string().min(1).max(128).optional(),
});

const asBody = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const boundBody = (value: unknown, expected: Record<string, string>) => {
  const incoming = asBody(value);
  for (const [name, id] of Object.entries(expected)) {
    if (incoming[name] !== undefined) z.literal(id).parse(incoming[name]);
  }
  return { ...incoming, ...expected };
};

const filtersOf = (req: Request) => ({
  ...(req.query.status
    ? {
        status: z
          .enum(["pending", "approved", "rejected", "expired", "revoked"])
          .parse(req.query.status),
      }
    : {}),
  ...(req.query.agentId ? { agentId: uuid.parse(req.query.agentId) } : {}),
  ...(req.query.q ? { query: z.string().trim().max(120).parse(req.query.q) } : {}),
  ...(req.query.cursor !== undefined
    ? {
        cursor: z
          .string()
          .regex(/^[1-9][0-9]{0,6}$/)
          .parse(req.query.cursor),
      }
    : {}),
});

/** Ponto de registro M03. Não monta compose-persona-v2. */
export function registerGestaoPedidosRoutes(app: Express, input: GestaoPedidosHttpInput): void {
  app.get("/api/admin/contas/:accountRef/agentes", async (req, res) => {
    const accountRef = opaque.parse(req.params.accountRef);
    const agentes = await input.pedidos.listAgents(
      input.session(req.get("cookie"), "cliente"),
      accountRef,
    );
    res.json({ agentes });
  });
  app.get("/api/admin/contas/:accountRef/pedidos", async (req, res) => {
    const accountRef = opaque.parse(req.params.accountRef);
    const page = await input.pedidos.listClientRequests(
      input.session(req.get("cookie"), "cliente"),
      accountRef,
      filtersOf(req),
    );
    res.json(page);
  });
  app.post("/api/admin/contas/:accountRef/pedidos", async (req, res) => {
    const accountRef = opaque.parse(req.params.accountRef);
    const incoming = boundBody(req.body, { accountRef });
    const body = requestIntentSchema.parse({
      ...incoming,
      accountRef,
      action: z.literal("request").default("request").parse(incoming.action),
    });
    res.json(await input.pedidos.submitRequest(input.session(req.get("cookie"), "cliente"), body));
  });
  app.post("/api/admin/contas/:accountRef/pedidos/:requestId/reenviar", async (req, res) => {
    const accountRef = opaque.parse(req.params.accountRef);
    const requestId = uuid.parse(req.params.requestId);
    const incoming = boundBody(req.body, { accountRef, requestId });
    const body = requestIntentSchema.parse({
      ...incoming,
      accountRef,
      requestId,
      action: z.enum(["resend", "reopen"]).default("resend").parse(incoming.action),
    });
    res.json(await input.pedidos.submitRequest(input.session(req.get("cookie"), "cliente"), body));
  });
  app.get("/api/admin/contas/:accountRef/tentativas/:attemptId", async (req, res) => {
    const accountRef = opaque.parse(req.params.accountRef);
    const attemptId = uuid.parse(req.params.attemptId);
    res.json(
      await input.pedidos.readAttempt(
        input.session(req.get("cookie"), "cliente"),
        "cliente",
        attemptId,
        accountRef,
      ),
    );
  });
  app.get("/api/gestao/pedidos", async (req, res) => {
    res.json(
      await input.pedidos.listInbox(input.session(req.get("cookie"), "gestao"), {
        ...filtersOf(req),
        ...(req.query.requestId ? { requestId: uuid.parse(req.query.requestId) } : {}),
      }),
    );
  });
  app.post("/api/gestao/pedidos/:requestId/decisao", async (req, res) => {
    const requestId = uuid.parse(req.params.requestId);
    const { review, ...body } = decisionIntentSchema.parse(boundBody(req.body, { requestId }));
    const verify = review
      ? async (userId: string) => {
          if (!input.ownerReads)
            throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Revisão indisponível.");
          await input.ownerReads.verifyReview(userId, review, body, input.oauth);
        }
      : undefined;
    res.json(
      await input.pedidos.decideInbox(input.session(req.get("cookie"), "gestao"), body, verify),
    );
  });
  app.get("/api/gestao/tentativas/:attemptId", async (req, res) => {
    const attemptId = uuid.parse(req.params.attemptId);
    res.json(
      await input.pedidos.readAttempt(
        input.session(req.get("cookie"), "gestao"),
        "gestao",
        attemptId,
      ),
    );
  });
  app.get("/api/gestao/revisao-acesso", async (req, res) => {
    const codigo = z.string().min(1).max(200).parse(req.query.codigo);
    res.json(await input.pedidos.reviewPublicLink(codigo));
  });
  app.get("/api/gestao/revisao-acesso/status", async (req, res) => {
    const codigo = z.string().min(1).max(200).parse(req.query.codigo);
    res.json(await input.pedidos.statusPublicLink(codigo));
  });
  app.post("/api/gestao/revisao-acesso/decisao", async (req, res) => {
    const body = publicDecisionSchema.parse(asBody(req.body));
    res.json(await input.pedidos.decidePublicLink(body.handle, body));
  });
}

export function gestaoPedidosErrorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (error instanceof GestaoFailure) {
    res.status(error.httpStatus).json({ error: error.toErro() });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({
      error: {
        code: "GESTAO_VALIDATION",
        httpStatus: 400,
        supportId: "00000000-0000-4000-8000-000000000000",
        retry: false,
      },
    });
    return;
  }
  next(error);
}

export { GESTAO_PEDIDOS_PATHS };
