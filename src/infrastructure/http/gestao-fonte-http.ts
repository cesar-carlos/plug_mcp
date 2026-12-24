import type { PersonaAdministration } from "../../application/persona-v2/administration.js";
import type { Express } from "express";
import { z } from "zod";
import type { GestaoFonteCadastro } from "../../application/persona-v2/gestao-fonte-cadastro.js";
import {
  isSourceConfirmationBody,
  sourceConfirmationSchema,
  sourceRegistrationSchema,
  sourceVerifySchema,
} from "../../application/persona-v2/source-registration.js";
import { GESTAO_FONTE_CODES } from "../../application/persona-v2/gestao-fonte-rotas.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

export interface GestaoFonteHttpInput {
  readonly cadastro: GestaoFonteCadastro;
  readonly administration?: {
    addSource: (
      sessionId: string,
      input: Parameters<PersonaAdministration["addSource"]>[1],
    ) => Promise<unknown>;
  };
  readonly session: (cookie: string | undefined) => string;
}

/** Ponto de registro para P00/W02. Não monta compose-persona-v2. */
export function registerGestaoFonteRoutes(app: Express, input: GestaoFonteHttpInput): void {
  app.post("/api/admin/personas/:personaId/fontes/verificar", async (req, res) => {
    const personaId = z.uuid().parse(req.params.personaId);
    const body = sourceVerifySchema.parse(req.body);
    res.json(await input.cadastro.verify(input.session(req.get("cookie")), personaId, body));
  });
  app.get("/api/admin/personas/:personaId/fontes/tentativas/:attemptId", async (req, res) => {
    const personaId = z.uuid().parse(req.params.personaId);
    const attemptId = z.uuid().parse(req.params.attemptId);
    res.json(
      await input.cadastro.readAttempt(input.session(req.get("cookie")), personaId, attemptId),
    );
  });
  app.get("/api/admin/personas/:personaId/fontes/tentativas", async (req, res) => {
    const personaId = z.uuid().parse(req.params.personaId);
    res.json({
      tentativas: await input.cadastro.listAttempts(input.session(req.get("cookie")), personaId),
    });
  });
  app.post("/api/admin/personas/:personaId/fontes", async (req, res) => {
    const personaId = z.uuid().parse(req.params.personaId);
    const sessionId = input.session(req.get("cookie"));
    if (isSourceConfirmationBody(req.body)) {
      const body = sourceConfirmationSchema.parse(req.body);
      res.json(await input.cadastro.confirm(sessionId, personaId, body));
      return;
    }
    if (!input.administration) {
      throw new PersonaV2Error(
        "INVALID_PLAN",
        "Confirmação protegida exige attemptId, previewRef, expectedRevision e confirmed.",
      );
    }
    const body = sourceRegistrationSchema.parse(req.body);
    res.status(201).json({
      fonte: await input.administration.addSource(sessionId, { personaId, ...body }),
    });
  });
}

export function gestaoFonteHttpStatus(error: PersonaV2Error): number {
  if (error.code === "ADMIN_SESSION_EXPIRED") return 401;
  if (error.code === "AUTHORIZATION_DENIED") return 403;
  return 409;
}

export function gestaoFonteHttpCode(error: PersonaV2Error): string {
  if (error.hint === GESTAO_FONTE_CODES.accountMismatch) return GESTAO_FONTE_CODES.accountMismatch;
  if (error.hint === GESTAO_FONTE_CODES.revoked) return GESTAO_FONTE_CODES.revoked;
  if (error.hint === GESTAO_FONTE_CODES.pending) return GESTAO_FONTE_CODES.pending;
  if (error.code === "OPERATION_EXPIRED") return GESTAO_FONTE_CODES.expired;
  if (error.code === "OPERATION_CONFLICT" && error.message.includes("incerto")) {
    return GESTAO_FONTE_CODES.unconfirmed;
  }
  return error.code;
}
