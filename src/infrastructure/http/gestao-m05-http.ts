import type { Express, Request, Response } from "express";
import { z } from "zod";
import {
  GESTAO_OWNER_ISSUER,
  type GestaoPersonaAuthorization,
  type GestaoOriginatorRef,
} from "../../application/persona-v2/gestao-persona-authorization.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  gestaoActionSchema,
  gestaoConsentSelectionV2Schema,
  gestaoNewAgentIdsSchema,
} from "../../domain/persona-v2/gestao-persistence.js";

const uuid = z.uuid();
const originatorSchema = z.strictObject({
  kind: z.literal("persona_token"),
  id: uuid,
  version: z.number().int().positive(),
  personaId: uuid,
});
const entrySchema = z.strictObject({
  accountLinkId: uuid,
  accountLinkVersion: z.number().int().positive(),
  actions: z.array(gestaoActionSchema).max(3).readonly(),
  agentIds: z.array(uuid).max(1000).readonly(),
  newAgentIds: gestaoNewAgentIdsSchema,
  expiresAt: z.iso.datetime().optional(),
});

export interface GestaoM05HttpInput {
  readonly authorization: GestaoPersonaAuthorization;
  readonly now: () => Date;
  readonly hubOrigin: string;
  readonly sessionOwnerId: (req: Request) => string | null;
}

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

const originatorOf = (personaId: string, body: unknown): GestaoOriginatorRef => {
  const parsed = originatorSchema.parse(body);
  if (parsed.personaId !== personaId) {
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Originador fora da persona.");
  }
  return parsed;
};

/**
 * Isolated M05 HTTP. `{ entries }` is the consent/grant body. Empty entries are zero.
 * Production compose never mounts this. T02 token routes stay v1 selection, not entries.
 */
export const registerGestaoM05Routes = (app: Express, input: GestaoM05HttpInput): void => {
  const requireOwner = (req: Request, personaId: string): void => {
    const ownerId = input.sessionOwnerId(req);
    if (!ownerId) {
      throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
    }
    void personaId;
    void ownerId;
  };

  app.get("/api/admin/personas/:personaId/contas", async (req, res) => {
    try {
      const personaId = uuid.parse(req.params.personaId);
      requireOwner(req, personaId);
      res.json({ contas: await input.authorization.listAccountLinks(personaId) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/personas/:personaId/contas", async (req, res) => {
    try {
      const personaId = uuid.parse(req.params.personaId);
      requireOwner(req, personaId);
      const body = z
        .strictObject({
          hubClientId: z.string().min(1).max(200),
          id: uuid.optional(),
        })
        .parse(req.body);
      const linked = await input.authorization.linkAccount({
        id: body.id ?? crypto.randomUUID(),
        personaId,
        hubOrigin: input.hubOrigin,
        hubClientId: body.hubClientId,
      });
      res.status(201).json(linked);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/personas/:personaId/grants", async (req, res) => {
    try {
      const personaId = uuid.parse(req.params.personaId);
      requireOwner(req, personaId);
      const body = z
        .strictObject({
          originator: originatorSchema,
          entries: z.array(entrySchema).max(1000).readonly(),
        })
        .parse(req.body);
      const originator = originatorOf(personaId, body.originator);
      const granted = await input.authorization.issueGrants(
        originator,
        body.entries.map((entry) => ({
          ...entry,
          expiresAt: entry.expiresAt ? new Date(entry.expiresAt) : null,
        })),
        input.now(),
        GESTAO_OWNER_ISSUER,
      );
      res.status(201).json({ entries: granted });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/personas/:personaId/consentimento", async (req, res) => {
    try {
      const personaId = uuid.parse(req.params.personaId);
      requireOwner(req, personaId);
      const body = z
        .strictObject({
          originator: originatorSchema,
          entries: gestaoConsentSelectionV2Schema.shape.entries,
        })
        .parse(req.body);
      const originator = originatorOf(personaId, body.originator);
      const selection = await input.authorization.confirmConsent(
        originator,
        { entries: body.entries },
        input.now(),
      );
      res.json(selection);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/personas/:personaId/poder", async (req, res) => {
    try {
      const personaId = uuid.parse(req.params.personaId);
      requireOwner(req, personaId);
      const originator = originatorOf(personaId, {
        kind: "persona_token",
        id: z.string().parse(req.query.tokenId),
        version: z.coerce
          .number()
          .int()
          .positive()
          .parse(req.query.version ?? "1"),
        personaId,
      });
      const oauthConsent = req.query.oauthConsent === "true";
      const power = await input.authorization.effective({
        originator,
        oauthConsent,
        now: input.now(),
      });
      res.json({ entries: power, zero: power.length === 0 });
    } catch (error) {
      sendError(res, error);
    }
  });
};
