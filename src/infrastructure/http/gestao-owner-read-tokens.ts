import type { Express, Request } from "express";
import { z } from "zod";
import type { OwnerReadTokens } from "../../application/persona-v2/gestao-owner-read-tokens.js";
import type { GestaoWebSessions } from "../../application/persona-v2/gestao-web-sessions.js";
import { profileCookieName, readOpaqueSessionId } from "./profile-cookies.js";
import { createRateLimiter } from "./rate-limit.js";

const rotation = z.strictObject({
  expectedVersion: z.int().positive(),
  confirmed: z.literal(true),
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
});

/** Registered after browser origin and management session CSRF verification. */
export function registerOwnerReadTokenRoutes(
  app: Express,
  tokens: OwnerReadTokens,
  gestao: GestaoWebSessions,
  secure: boolean,
): void {
  const session = (req: Request) =>
    readOpaqueSessionId(req.get("cookie"), profileCookieName("gestao", secure));
  app.get("/api/gestao/tokens", async (req, res) => {
    const id = session(req);
    const actor = await gestao.readGestao(id);
    res
      .set("Cache-Control", "no-store")
      .json({ tokens: await gestao.readAsOwner(id, () => tokens.list(actor, id)) });
  });
  app.post("/api/gestao/tokens", async (req, res) => {
    const id = session(req);
    const actor = await gestao.readGestao(id);
    const result = await gestao.readAsOwner(id, (access) => tokens.issue(actor, access, req.body));
    res.set("Cache-Control", "no-store").status(201).json(result);
  });
  app.post("/api/gestao/tokens/:tokenId/reduzir", async (req, res) => {
    const tokenId = z.uuid().parse(req.params.tokenId);
    const id = session(req);
    const actor = await gestao.readGestao(id);
    await gestao.readAsOwner(id, () => tokens.reduce(actor, tokenId, req.body));
    res.status(204).end();
  });
  app.post(
    "/api/gestao/tokens/:tokenId/rotacionar",
    createRateLimiter({ windowMs: 60000, max: 10 }),
    async (req, res) => {
      const tokenId = z.uuid().parse(req.params.tokenId);
      const body = rotation.parse(req.body);
      req.body = undefined;
      const actor = await gestao.reauthenticateOwner(session(req), body.email, body.password);
      const result = await tokens.rotate(actor, tokenId, body.expectedVersion);
      res.set("Cache-Control", "no-store").json(result);
    },
  );
  app.post("/api/gestao/tokens/:tokenId/revogar", async (req, res) => {
    z.strictObject({}).parse(req.body);
    const tokenId = z.uuid().parse(req.params.tokenId);
    const id = session(req);
    const actor = await gestao.readGestao(id);
    await gestao.readAsOwner(id, (access) => tokens.revoke(actor, access, tokenId));
    res.status(204).end();
  });
}
