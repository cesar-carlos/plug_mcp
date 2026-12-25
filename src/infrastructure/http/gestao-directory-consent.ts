import type { Express } from "express";
import { z } from "zod";
import { readDirectory } from "../../application/persona-v2/gestao-admin-directory.js";
import type { OwnerReadTokens } from "../../application/persona-v2/gestao-owner-read-tokens.js";
import type { GestaoWebSessions } from "../../application/persona-v2/gestao-web-sessions.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import { profileCookieName, readOpaqueSessionId } from "./profile-cookies.js";
import { createRateLimiter } from "./rate-limit.js";

export function registerDirectoryConsent(
  app: Express,
  sessions: GestaoWebSessions,
  tokens: OwnerReadTokens,
  secure: boolean,
  get: (access: string, path: string) => Promise<unknown>,
): void {
  app.post(
    "/api/gestao/tokens/:tokenId/diretorio",
    createRateLimiter({ windowMs: 60000, max: 20 }),
    async (req, res) => {
      const tokenId = z.uuid().parse(req.params.tokenId);
      const { expectedVersion, enabled } = z
        .strictObject({ expectedVersion: z.int().positive(), enabled: z.boolean() })
        .parse(req.body);
      const sessionId = readOpaqueSessionId(req.get("cookie"), profileCookieName("gestao", secure));
      const actor = await sessions.readGestao(sessionId);
      const validate = async () => {
        const current = await sessions.readGestao(sessionId);
        if (!current.admin || current.userId !== actor.userId)
          throw new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão administrativa indisponível.");
      };
      const directoryUntil = await tokens.setDirectory(
        actor,
        tokenId,
        expectedVersion,
        enabled
          ? {
              sessionId,
              validate,
              read: async (query) => {
                await validate();
                return sessions.readAsOwner(sessionId, (access) =>
                  readDirectory(query, (path) => get(access, path)),
                );
              },
            }
          : undefined,
      );
      res.set("Cache-Control", "no-store").json({ directoryUntil });
    },
  );
}
