import { createHash, randomUUID } from "node:crypto";
import type { Express, Request } from "express";
import { GestaoOAuth } from "../application/persona-v2/gestao-oauth.js";
import { GestaoOwnerInboxFromCycle } from "../application/persona-v2/gestao-owner-inbox.js";
import {
  gestaoOwnerConsentFromTokenSummaries,
  gestaoOwnerCredentialLooksLikeJwt,
  gestaoOwnerPrincipalFromManual,
  gestaoOwnerPrincipalFromOAuth,
} from "../application/persona-v2/gestao-owner-credential.js";
import {
  GestaoOwnerFailure,
  GestaoOwnerTools,
} from "../application/persona-v2/gestao-owner-tools.js";
import { gestaoOAuthPolicy } from "../application/persona-v2/gestao-catalog.js";
import { GestaoTokens } from "../application/persona-v2/gestao-tokens.js";
import type { CryptoPort } from "../domain/ports/crypto.port.js";
import type { GestaoAccessCyclePort } from "../domain/ports/gestao-access-cycle.port.js";
import type { GestaoConsoleSessionPort } from "../domain/ports/gestao-credential.port.js";
import type { GestaoUserSessionPort } from "../domain/ports/gestao-web.port.js";
import type { GestaoOwnerPrincipal } from "../domain/ports/gestao-owner-tools.port.js";
import { PersonaV2Error } from "../domain/persona-v2/model.js";
import { registerGestaoCredentialSurface } from "../infrastructure/http/gestao-registration.js";
import {
  registerGestaoOwnerHumanDecisionRoutes,
  registerGestaoOwnerToolRoutes,
} from "../infrastructure/mcp/gestao-owner-tools-http.js";
import { MemoryGestaoCredentialRepository } from "../infrastructure/persistence/memory/memory-gestao-user.js";

export interface GestaoI01CredentialInput {
  readonly publicBaseUrl: string;
  readonly crypto: CryptoPort;
  readonly now: () => Date;
  readonly cycle: GestaoAccessCyclePort;
  readonly userSessions: GestaoUserSessionPort;
  readonly readGestaoSessionId: (cookie: string | undefined) => string;
  readonly oauthClients?: Readonly<Record<string, readonly string[]>>;
}

export interface GestaoI01CredentialHooks {
  readonly tokens: GestaoTokens;
  readonly oauth: GestaoOAuth;
  readonly ownerTools: GestaoOwnerTools;
  readonly m06CredentialSurface: (app: Express) => void;
  readonly t02OwnerTools: (app: Express) => void;
}

const ownerAuthDenied = (message: string): GestaoOwnerFailure =>
  new GestaoOwnerFailure("GESTAO_FORBIDDEN", 403, randomUUID(), message);

/**
 * Isolated M06+T02 wiring. Production compose never calls this.
 * M06 keeps v1 `listar_*` selection; saveConsent still persists M05 `{ entries }`.
 * T02 catalog uses Bearer resolve; human POST uses User cookie + confirmHumanDecision.
 */
export function createGestaoI01CredentialHooks(
  input: GestaoI01CredentialInput,
): GestaoI01CredentialHooks {
  const repository = new MemoryGestaoCredentialRepository(input.now);
  const authority = {
    current: (): Promise<{ active: boolean; admin: boolean }> =>
      Promise.resolve({
        active: true,
        admin: false,
      }),
  };
  const tokens = new GestaoTokens(repository, input.crypto, authority, input.now);
  const oauth = new GestaoOAuth(
    repository,
    input.crypto,
    { validate: (): Promise<void> => Promise.resolve() },
    gestaoOAuthPolicy(input.publicBaseUrl, input.oauthClients ?? {}),
    (verifier) => createHash("sha256").update(verifier).digest("base64url"),
    authority,
    () => input.now().getTime(),
  );
  const ownerTools = new GestaoOwnerTools({
    inbox: new GestaoOwnerInboxFromCycle(input.cycle),
    publicBaseUrl: input.publicBaseUrl,
    now: input.now,
  });
  const sessions: GestaoConsoleSessionPort = {
    read: (sessionId) => {
      const session = input.userSessions.find(sessionId, input.now());
      if (!session) {
        return Promise.reject(
          new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão de gestão ausente."),
        );
      }
      return Promise.resolve({
        userId: session.userId,
        hubOrigin: session.hubOrigin,
        hubUserId: session.userId,
        admin: session.admin,
        expiresAt: session.expiresAt,
      });
    },
  };
  const readSessionId = (req: Request): string => input.readGestaoSessionId(req.get("cookie"));
  const resolvePrincipal = async (
    bearer: string,
    resource: "manual" | "oauth",
  ): Promise<GestaoOwnerPrincipal> => {
    if (gestaoOwnerCredentialLooksLikeJwt(bearer)) {
      throw ownerAuthDenied("A prova de gestão não é um JWT de sessão.");
    }
    try {
      if (resource === "oauth") {
        return gestaoOwnerPrincipalFromOAuth(await oauth.resolve(bearer));
      }
      return gestaoOwnerPrincipalFromManual(await tokens.resolveManual(bearer));
    } catch (error) {
      if (error instanceof GestaoOwnerFailure) {
        throw error;
      }
      if (error instanceof PersonaV2Error) {
        throw ownerAuthDenied("Credencial de gestão inválida ou expirada.");
      }
      throw error;
    }
  };
  const resolveHuman = async (sessionId: string): Promise<GestaoOwnerPrincipal> => {
    const session = await sessions.read(sessionId);
    const listed = await tokens.list(session);
    return {
      userId: session.userId,
      hubOrigin: session.hubOrigin,
      credentialKind: "human_session",
      proof: null,
      connectionId: session.userId,
      consent: gestaoOwnerConsentFromTokenSummaries(session.userId, listed, input.now()),
    };
  };
  return {
    tokens,
    oauth,
    ownerTools,
    m06CredentialSurface: (app) => {
      registerGestaoCredentialSurface(app, {
        oauth,
        tokens,
        publicBaseUrl: input.publicBaseUrl,
        mountMcp: false,
        sessions,
        readSessionId,
      });
    },
    t02OwnerTools: (app) => {
      registerGestaoOwnerToolRoutes(app, {
        tools: ownerTools,
        resolvePrincipal,
      });
      registerGestaoOwnerHumanDecisionRoutes(app, {
        tools: ownerTools,
        resolveHuman,
        readSessionId: input.readGestaoSessionId,
      });
    },
  };
}
