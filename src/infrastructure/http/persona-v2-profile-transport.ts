import { type GestaoOwnerReads, probes } from "../plug-server/gestao-owner-reads.js";
import type { Express, RequestHandler } from "express";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { GestaoWebSessions } from "../../application/persona-v2/gestao-web-sessions.js";
import type { CryptoPort } from "../../domain/ports/crypto.port.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  clearProfileCookie,
  profileCookieName,
  profileCookieOptions,
  readOpaqueSessionId,
  setProfileCookie,
} from "./profile-cookies.js";

const credentialsSchema = z.strictObject({
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
});

export interface ProfileTransportContext {
  readonly origin: string;
  readonly secure: boolean;
  readonly json: RequestHandler;
  readonly readAdminSession: (cookie: string | undefined) => string;
}

export interface ProfileTransportRegistration {
  clientSession?(sessionId: string): object;
  beforeAdminSession(app: Express, ctx: Omit<ProfileTransportContext, "readAdminSession">): void;
  afterAdminSession(app: Express, ctx: ProfileTransportContext): void;
  onAdminLogout(sessionId: string): Promise<"revoked" | "unconfirmed" | "skipped">;
}

export function createProfileTransport(input: {
  gestao: GestaoWebSessions;
  reads?: GestaoOwnerReads;
  ownerTokens?: boolean;
  ownerReadOnly?: boolean;
  ownerPrepareDecision?: boolean;
  ownerOAuth?: boolean;
  personaAccounts?: boolean;
  crypto: CryptoPort;
}): ProfileTransportRegistration {
  const capabilities = input.reads ? ["F01", "F02", "F03", "F04", "F10"] : [];
  const csrfTokens = new Map<string, { hash: string; expiresAt: Date }>();
  const loginAttempts = new Map<string, { count: number; reset: number }>();
  const cookieNameFor = (secure: boolean): string => profileCookieName("gestao", secure);

  const prune = (now: number): void => {
    for (const [id, entry] of csrfTokens) {
      if (entry.expiresAt.getTime() <= now) csrfTokens.delete(id);
    }
    for (const [id, entry] of loginAttempts) {
      if (entry.reset <= now) loginAttempts.delete(id);
    }
  };

  const rateLimit = (key: string, now: number): number | null => {
    const attempt = loginAttempts.get(key) ?? { count: 0, reset: now + 60000 };
    attempt.count += 1;
    loginAttempts.set(key, attempt);
    if (attempt.count > 10 || loginAttempts.size > 10000) {
      return Math.max(1, Math.ceil((attempt.reset - now) / 1000));
    }
    return null;
  };

  const issueCsrf = (sessionId: string, expiresAt: Date): string => {
    const csrf = input.crypto.randomToken(32);
    csrfTokens.set(input.crypto.sha256Hex(sessionId), {
      hash: input.crypto.sha256Hex(csrf),
      expiresAt,
    });
    return csrf;
  };

  const assertCsrf = (sessionId: string, provided: string | undefined): void => {
    const expected = csrfTokens.get(input.crypto.sha256Hex(sessionId));
    if (!expected || expected.expiresAt <= new Date()) {
      throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
    }
    if (
      !provided ||
      !timingSafeEqual(Buffer.from(input.crypto.sha256Hex(provided)), Buffer.from(expected.hash))
    ) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "CSRF inválido.");
    }
  };

  return {
    beforeAdminSession(app, ctx) {
      app.get("/api/gestao/disponibilidade", (_req, res) => {
        res.set("Cache-Control", "no-store").json({
          available: true,
          ownerTokens: input.ownerTokens === true,
          ...(input.ownerPrepareDecision ? { ownerPrepareDecision: true } : {}),
          ...(input.ownerOAuth ? { ownerOAuth: true } : {}),
          ...(input.personaAccounts ? { personaAccounts: true } : {}),
          ...(input.ownerReadOnly ? { ownerReadOnly: true } : {}),
        });
      });
      app.post("/api/gestao/login", ctx.json, async (req, res) => {
        const now = Date.now();
        prune(now);
        const retryAfter = rateLimit(req.ip ?? "unknown", now);
        if (retryAfter !== null) {
          res
            .set("Retry-After", String(retryAfter))
            .status(429)
            .json({
              error: {
                code: "RATE_LIMITED",
                message: `Muitas tentativas de entrada. Aguarde ${retryAfter} segundos antes de tentar novamente.`,
              },
            });
          return;
        }
        const credentials = credentialsSchema.parse(req.body);
        const login = await input.gestao.loginGestao(credentials.email, credentials.password);
        const csrfToken = issueCsrf(login.sessionId, login.expiresAt);
        setProfileCookie(
          res,
          cookieNameFor(ctx.secure),
          login.sessionId,
          profileCookieOptions(ctx.secure, 15 * 60 * 1000),
        );
        res.json({
          csrfToken,
          expiresAt: login.expiresAt,
          admin: login.admin,
          capabilities: login.admin ? [...capabilities, "F09"] : capabilities,
          profile: "gestao",
          actor: {
            kind: "user",
            id: login.userId,
            displayName: "Gestão",
            emailMasked: credentials.email.replace(/^(.).*(@.*)$/u, "$1***$2"),
            status: "active",
            role: login.admin ? "admin" : "owner",
          },
        });
      });
    },
    afterAdminSession(app, ctx) {
      const gestaoCookie = cookieNameFor(ctx.secure);
      const gestaoSession = (cookie: string | undefined): string =>
        readOpaqueSessionId(cookie, gestaoCookie);
      app.use("/api/gestao", (req, _res, next) => {
        if (req.path === "/login" || req.path === "/login/") {
          next();
          return;
        }
        assertCsrf(gestaoSession(req.get("cookie")), req.get("x-csrf-token"));
        next();
      });
      const reads = input.reads;
      if (reads) {
        app.get("/api/gestao/instalacao/:id/registro", async (req, res) => {
          z.strictObject({}).parse(req.query);
          const result = await input.gestao.readAsOwner(
            gestaoSession(req.get("cookie")),
            (access) => reads.installation(access, req.params.id),
          );
          res.set("Cache-Control", "no-store").json(result);
        });
        app.get("/api/gestao/catalogo/:id", async (req, res) => {
          z.strictObject({}).parse(req.query);
          const agent = await input.gestao.readAsOwner(gestaoSession(req.get("cookie")), (access) =>
            reads.agentDetail(access, req.params.id),
          );
          res.set("Cache-Control", "no-store").json({ agent });
        });
        app.get("/api/gestao/clientes/:id", async (req, res) => {
          z.strictObject({}).parse(req.query);
          const sessionId = gestaoSession(req.get("cookie"));
          const { userId } = await input.gestao.readGestao(sessionId);
          const client = await input.gestao.readAsOwner(sessionId, (access) =>
            reads.clientDetail(access, userId, req.params.id),
          );
          res.set("Cache-Control", "no-store").json({ client });
        });
        app.get("/api/gestao/catalogo", async (req, res) => {
          const result = await input.gestao.readAsOwner(
            gestaoSession(req.get("cookie")),
            (access) => reads.catalog(access, req.query),
          );
          res.set("Cache-Control", "no-store").json(result);
        });
        app.get("/api/gestao/clientes", async (req, res) => {
          const clients = await input.gestao.readAsOwner(
            gestaoSession(req.get("cookie")),
            (access) => reads.clients(access),
          );
          res.set("Cache-Control", "no-store").json({ clients });
        });
        app.get("/api/gestao/agentes/:id/clientes", async (req, res) => {
          const clients = await input.gestao.readAsOwner(
            gestaoSession(req.get("cookie")),
            (access) => reads.approved(access, req.params.id),
          );
          res.set("Cache-Control", "no-store").json({ clients });
        });
        for (const name of Object.keys(probes) as (keyof typeof probes)[]) {
          app.get("/api/gestao/diagnostico/" + name, async (req, res) => {
            res
              .set("Cache-Control", "no-store")
              .json(
                await input.gestao.readAsOwner(gestaoSession(req.get("cookie")), () =>
                  reads.probe(name),
                ),
              );
          });
        }
      }
      app.get("/api/gestao/sessao", async (req, res) => {
        const session = await input.gestao.readGestao(gestaoSession(req.get("cookie")));
        res.json({
          ...session,
          capabilities: session.admin ? [...capabilities, "F09"] : capabilities,
          actor: {
            id: session.userId,
            kind: "user",
            status: "active",
            role: session.admin ? "admin" : "owner",
            displayName: "Gestão",
          },
        });
      });
      app.post("/api/gestao/sessao/renovar", async (req, res) => {
        res.json(await input.gestao.renewGestao(gestaoSession(req.get("cookie"))));
      });
      app.post("/api/gestao/logout", async (req, res) => {
        const id = gestaoSession(req.get("cookie"));
        const result = await input.gestao.logoutGestao(id);
        csrfTokens.delete(input.crypto.sha256Hex(id));
        clearProfileCookie(res, gestaoCookie, ctx.secure);
        if (result.remote === "unconfirmed") {
          res.status(200).json(result);
          return;
        }
        res.status(204).end();
      });
      app.post("/api/admin/contas/autenticar", ctx.json, async (req, res) => {
        const credentials = credentialsSchema.parse(req.body);
        const ownerSessionId = ctx.readAdminSession(req.get("cookie"));
        res.json(
          await input.gestao.authenticateAdditional(
            ownerSessionId,
            credentials.email,
            credentials.password,
          ),
        );
      });
      app.get("/api/admin/contas", async (req, res) => {
        res.json(await input.gestao.listAdditional(ctx.readAdminSession(req.get("cookie"))));
      });
    },
    async onAdminLogout(sessionId) {
      return input.gestao.forgetClientBindings(sessionId);
    },
  };
}
