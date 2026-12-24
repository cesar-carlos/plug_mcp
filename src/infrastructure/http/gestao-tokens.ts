import type { Express, Request, Response } from "express";
import express from "express";
import { z } from "zod";
import type { GestaoTokens } from "../../application/persona-v2/gestao-tokens.js";
import type { GestaoConsoleSessionPort } from "../../domain/ports/gestao-credential.port.js";
import { TOKEN_JSON_BYTES } from "../../domain/persona-v2/admin-request-limits.js";
import { GESTAO_ACTIONS } from "../../application/persona-v2/gestao-catalog.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

const actionSchema = z.enum(GESTAO_ACTIONS);
const selectionFields = {
  actions: z.array(actionSchema).max(100).readonly().optional(),
  agentIds: z.array(z.uuid()).max(1000).readonly().optional(),
};

export interface GestaoTokenRouteSession {
  readSessionId(req: Request): string;
}

export const registerGestaoTokenRoutes = (
  app: Express,
  input: {
    tokens: GestaoTokens;
    sessions: GestaoConsoleSessionPort;
    readSessionId: (req: Request) => string;
  },
): void => {
  const tokenJson = express.json({ limit: TOKEN_JSON_BYTES });
  const load = async (req: Request) => input.sessions.read(input.readSessionId(req));
  const sendError = (res: Response, error: unknown): void => {
    if (error instanceof PersonaV2Error) {
      res.status(error.code === "OPERATION_CONFLICT" ? 409 : 403).json({
        error: { code: error.code, message: error.message },
      });
      return;
    }
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: { code: "INVALID_PLAN", message: "Pedido inválido." } });
      return;
    }
    res
      .status(503)
      .json({ error: { code: "AUTHORITY_UNAVAILABLE", message: "Serviço indisponível." } });
  };
  app.post("/api/gestao/tokens", tokenJson, async (req, res) => {
    try {
      const session = await load(req);
      const body = z
        .strictObject({
          name: z.string().min(1).max(200),
          expiresAt: z.iso.datetime().nullable(),
          ...selectionFields,
        })
        .parse(req.body);
      res.status(201).json(
        await input.tokens.issue(session, {
          name: body.name,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          actions: body.actions,
          agentIds: body.agentIds,
        }),
      );
    } catch (error) {
      sendError(res, error);
    }
  });
  app.get("/api/gestao/tokens", async (req, res) => {
    try {
      res.json({ tokens: await input.tokens.list(await load(req)) });
    } catch (error) {
      sendError(res, error);
    }
  });
  for (const action of ["editar", "rotacionar"] as const) {
    app.post(`/api/gestao/tokens/:tokenId/${action}`, tokenJson, async (req, res) => {
      try {
        const session = await load(req);
        const body = z
          .strictObject({
            expectedVersion: z.number().int().positive(),
            name: z.string().min(1).max(200),
            expiresAt: z.iso.datetime().nullable(),
            ...selectionFields,
          })
          .parse(req.body);
        res.json(
          await input.tokens.change(
            session,
            {
              tokenId: z.uuid().parse(req.params.tokenId),
              expectedVersion: body.expectedVersion,
              name: body.name,
              expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
              actions: body.actions,
              agentIds: body.agentIds,
            },
            action === "rotacionar",
          ),
        );
      } catch (error) {
        sendError(res, error);
      }
    });
  }
  app.post(
    "/api/gestao/tokens/:tokenId/revogar",
    express.json({ limit: "4kb" }),
    async (req, res) => {
      try {
        z.strictObject({}).parse(req.body ?? {});
        await input.tokens.revoke(await load(req), z.uuid().parse(req.params.tokenId));
        res.status(204).end();
      } catch (error) {
        sendError(res, error);
      }
    },
  );
};
