import type { GestaoOwnerReads } from "../infrastructure/plug-server/gestao-owner-reads.js";
import { timingSafeEqual } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { z } from "zod";
import { GestaoWebSessions } from "../application/persona-v2/gestao-web-sessions.js";
import { GestaoPedidos } from "../application/persona-v2/gestao-pedidos.js";
import { GestaoFonteCadastro } from "../application/persona-v2/gestao-fonte-cadastro.js";
import {
  GestaoI01SessionBridge,
  type GestaoI01AccountStatus,
} from "../application/persona-v2/gestao-i01-sessions.js";
import { PersonaV2Error, type Persona, type Source } from "../domain/persona-v2/model.js";
import { DomainError } from "../domain/errors/domain-error.js";
import { GestaoFailure } from "../domain/persona-v2/gestao/erros.js";
import { GestaoOwnerFailure } from "../application/persona-v2/gestao-owner-tools.js";
import { createGestaoI01CredentialHooks } from "./compose-gestao-i01-credentials.js";
import {
  createGestaoI01PersonaHooks,
  type GestaoI01PersonaHooks,
} from "./compose-gestao-i01-persona.js";
import {
  ADMIN_JSON_BYTES,
  isGestaoTokenWritePath,
} from "../domain/persona-v2/admin-request-limits.js";
import type { CryptoPort } from "../domain/ports/crypto.port.js";
import type {
  GestaoAuthenticationPort,
  GestaoUserSessionPort,
} from "../domain/ports/gestao-web.port.js";
import type { GestaoAccessCyclePort } from "../domain/ports/gestao-access-cycle.port.js";
import type { GestaoFonteCadastroStore } from "../domain/ports/gestao-fonte.port.js";
import type {
  AdministrativeSessionPort,
  SourceVerificationPort,
} from "../domain/ports/persona-v2.port.js";
import { rejectUnlessBrowserOrigin } from "../infrastructure/http/browser-origin.js";
import { createProfileTransport } from "../infrastructure/http/persona-v2-profile-transport.js";
import {
  clearProfileCookie,
  profileCookieName,
  profileCookieOptions,
  readOpaqueSessionId,
  setProfileCookie,
} from "../infrastructure/http/profile-cookies.js";
import {
  gestaoFonteHttpCode,
  gestaoFonteHttpStatus,
  registerGestaoFonteRoutes,
} from "../infrastructure/http/gestao-fonte-http.js";
import {
  gestaoPedidosErrorHandler,
  registerGestaoPedidosRoutes,
} from "../infrastructure/http/gestao-pedidos-http.js";
import { GestaoPersonaAuthorization } from "../application/persona-v2/gestao-persona-authorization.js";
import { registerPersonaSetupRoutes } from "../infrastructure/http/persona-v2-setup.js";
import { registerIsolatedGestaoSpa } from "../infrastructure/http/gestao-i01-spa.js";
import { registerGestaoM05Routes } from "../infrastructure/http/gestao-m05-http.js";
import { MemoryGestaoVinculoStore } from "../infrastructure/persistence/memory/memory-gestao-vinculos.js";
import { registerGestaoModules } from "./gestao-registration.js";

const credentialsSchema = z.strictObject({
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
});

const HUMAN_TTL_MS = 15 * 60 * 1000;

const LOGIN_PATHS = new Set([
  "/api/admin/login",
  "/api/gestao/login",
  "/api/admin/contas/autenticar",
]);

export interface GestaoI01ComposeInput {
  readonly publicBaseUrl: string;
  readonly crypto: CryptoPort;
  readonly now?: () => Date;
  readonly hub: GestaoAuthenticationPort;
  readonly ownerReads?: GestaoOwnerReads;
  readonly cycle: GestaoAccessCyclePort;
  readonly fonteStore: GestaoFonteCadastroStore;
  readonly sourceVerifier: SourceVerificationPort;
  readonly clientSessions: AdministrativeSessionPort;
  readonly userSessions: GestaoUserSessionPort;
  readonly accountStatus: (clientId: string) => GestaoI01AccountStatus;
  readonly displayName: (id: string) => string;
  readonly loadPersona: (personaId: string) => Promise<Persona | null>;
  readonly listPersonas?: (ownerClientId: string) => Promise<readonly Persona[]>;
  readonly listSources: (personaId: string) => Promise<readonly Source[]>;
  readonly sourceClientId?: (personaId: string, fonteId: string) => Promise<string | null>;
  readonly oauthClients?: Readonly<Record<string, readonly string[]>>;
}

export interface GestaoI01Runtime {
  readonly app: Express;
  readonly gestao: GestaoWebSessions;
  readonly pedidos: GestaoPedidos;
  readonly cadastro: GestaoFonteCadastro;
  readonly bridge: GestaoI01SessionBridge;
  readonly persona: GestaoI01PersonaHooks;
  readonly m05: GestaoPersonaAuthorization;
}

/**
 * Isolated HTTP compose for I01. Production compose-persona-v2 does not call this
 * and does not mount /management/* or gestão hooks.
 */
export function createGestaoI01App(input: GestaoI01ComposeInput): GestaoI01Runtime {
  const now = input.now ?? (() => new Date());
  const origin = new URL(input.publicBaseUrl).origin;
  const secure = origin.startsWith("https:");
  const adminCookie = profileCookieName("admin", secure);
  const gestao = new GestaoWebSessions(
    input.crypto,
    now,
    input.hub,
    input.userSessions,
    input.clientSessions,
  );
  const bridge = new GestaoI01SessionBridge({
    now,
    gestao,
    clientSessions: input.clientSessions,
    userSessions: input.userSessions,
    accountStatus: input.accountStatus,
    displayName: input.displayName,
  });
  const pedidos = new GestaoPedidos({ sessions: bridge, cycle: input.cycle });
  const sources = new Map<string, Source[]>();
  const cadastro = new GestaoFonteCadastro({
    now,
    crypto: input.crypto,
    hubOrigin: input.hub.hubOrigin,
    sourceVerifier: input.sourceVerifier,
    store: input.fonteStore,
    validateSession: (sessionId) => {
      const session = input.clientSessions.find(sessionId, now());
      if (!session) {
        return Promise.reject(
          new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada."),
        );
      }
      return Promise.resolve(session);
    },
    loadPersona: input.loadPersona,
    listSources: async (personaId) =>
      (await input.listSources(personaId)) ?? sources.get(personaId) ?? [],
    sourceClientId:
      input.sourceClientId ??
      (async (personaId, fonteId) =>
        (await input.fonteStore.sourceClient(personaId, fonteId))?.hubClientId ?? null),
    accountRefResolve: bridge,
  });
  const transport = createProfileTransport({
    ownerTokens: true,
    gestao,
    crypto: input.crypto,
    reads: input.ownerReads,
  });
  const csrfTokens = new Map<string, { hash: string; expiresAt: Date }>();
  const loginAttempts = new Map<string, { count: number; reset: number }>();
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  const json = express.json({ limit: ADMIN_JSON_BYTES });
  app.use((req, res, next) => {
    if (isGestaoTokenWritePath(req.path, req.method)) {
      next();
      return;
    }
    json(req, res, next);
  });
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use("/api/admin", rejectUnlessBrowserOrigin(origin));
  app.use("/api/gestao", rejectUnlessBrowserOrigin(origin));

  const issueCsrf = (sessionId: string, expiresAt: Date): string => {
    const csrf = input.crypto.randomToken(32);
    csrfTokens.set(input.crypto.sha256Hex(sessionId), {
      hash: input.crypto.sha256Hex(csrf),
      expiresAt,
    });
    return csrf;
  };
  const rateLimit = (key: string): number | null => {
    const instant = Date.now();
    const attempt = loginAttempts.get(key) ?? { count: 0, reset: instant + 60000 };
    attempt.count += 1;
    loginAttempts.set(key, attempt);
    if (attempt.count > 10) {
      return Math.max(1, Math.ceil((attempt.reset - instant) / 1000));
    }
    return null;
  };
  const readAdminSession = (cookie: string | undefined): string =>
    readOpaqueSessionId(cookie, adminCookie);
  const gestaoCookie = profileCookieName("gestao", secure);
  const readGestaoSession = (cookie: string | undefined): string =>
    readOpaqueSessionId(cookie, gestaoCookie);
  const credentials = createGestaoI01CredentialHooks({
    publicBaseUrl: input.publicBaseUrl,
    crypto: input.crypto,
    now,
    cycle: input.cycle,
    userSessions: input.userSessions,
    readGestaoSessionId: readGestaoSession,
    ...(input.oauthClients ? { oauthClients: input.oauthClients } : {}),
  });
  const persona = createGestaoI01PersonaHooks({
    app,
    publicBaseUrl: input.publicBaseUrl,
    crypto: input.crypto,
    now,
    cycle: input.cycle,
    loadPersona: input.loadPersona,
    listSources: async (personaId) =>
      (await input.listSources(personaId)) ?? sources.get(personaId) ?? [],
    loginOwner: async (email, password) => {
      const tokens = await input.hub.login("client", email, password);
      const identity = await input.hub.profile("client", tokens.accessToken);
      if (identity.kind !== "client") {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Responsável ou delegação divergente.");
      }
      return { clientId: identity.clientId, active: identity.active };
    },
  });
  const m05 = new GestaoPersonaAuthorization(new MemoryGestaoVinculoStore());

  registerGestaoModules(app, {
    m02SessionTransport: (mounted) => {
      transport.beforeAdminSession(mounted, { origin, secure, json });
      mounted.post("/api/admin/login", json, async (req, res) => {
        const retryAfter = rateLimit(req.ip ?? "unknown");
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
        const tokens = await input.hub.login("client", credentials.email, credentials.password);
        const identity = await input.hub.profile("client", tokens.accessToken);
        if (identity.kind !== "client" || !identity.active) {
          await input.hub.logout("client", tokens.refreshToken).catch(() => "unconfirmed");
          throw new PersonaV2Error("AUTHORIZATION_DENIED", "Não foi possível entrar.");
        }
        const expiresAt = new Date(now().getTime() + HUMAN_TTL_MS);
        const sessionId = input.clientSessions.create({
          owner: {
            id: identity.clientId,
            hubOrigin: input.hub.hubOrigin,
            hubClientId: identity.clientId,
          },
          accessToken: tokens.accessToken,
          expiresAt,
        });
        const csrfToken = issueCsrf(sessionId, expiresAt);
        setProfileCookie(res, adminCookie, sessionId, profileCookieOptions(secure, HUMAN_TTL_MS));
        const displayName = input.displayName(identity.clientId);
        res.json({
          csrfToken,
          expiresAt,
          profile: "cliente",
          ownerClientId: identity.clientId,
          actor: {
            kind: "client",
            id: identity.clientId,
            displayName,
            emailMasked: credentials.email.replace(/^(.).*(@.*)$/u, "$1***$2"),
            status: "active",
            role: "none",
          },
          ownerAccount: {
            accountRef: identity.clientId,
            displayName,
            role: "owner",
            status: "active",
          },
          actingAccountRef: identity.clientId,
        });
      });
      mounted.use("/api/admin", (req, _res, next) => {
        const normalized = req.path.replace(/\/$/, "") || "/";
        if (normalized === "/login") {
          next();
          return;
        }
        const id = readAdminSession(req.get("cookie"));
        const expected = csrfTokens.get(input.crypto.sha256Hex(id));
        const provided = req.get("x-csrf-token");
        if (!expected || expected.expiresAt <= now()) {
          throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
        }
        if (
          !provided ||
          !timingSafeEqual(
            Buffer.from(input.crypto.sha256Hex(provided)),
            Buffer.from(expected.hash),
          )
        ) {
          throw new PersonaV2Error("AUTHORIZATION_DENIED", "CSRF inválido.");
        }
        next();
      });
      transport.afterAdminSession(mounted, {
        origin,
        secure,
        json,
        readAdminSession,
      });
      mounted.post("/api/admin/logout", async (req, res) => {
        const id = readAdminSession(req.get("cookie"));
        const remote = await gestao.forgetClientBindings(id);
        input.clientSessions.remove(id);
        csrfTokens.delete(input.crypto.sha256Hex(id));
        clearProfileCookie(res, adminCookie, secure);
        if (remote === "unconfirmed") {
          res.status(200).json({
            local: true,
            remote,
            message: "Saída local concluída, revogação remota não confirmada.",
          });
          return;
        }
        res.status(204).end();
      });
    },
    m03AccessConsole: (mounted) => {
      registerGestaoPedidosRoutes(mounted, {
        pedidos,
        session: (cookie, perfil) => {
          const name = profileCookieName(perfil === "gestao" ? "gestao" : "admin", secure);
          return readOpaqueSessionId(cookie, name);
        },
      });
    },
    m04FonteCadastro: (mounted) => {
      registerGestaoFonteRoutes(mounted, {
        cadastro,
        session: (cookie) => readOpaqueSessionId(cookie, adminCookie),
      });
    },
    m05PersonaVinculos: (mounted) => {
      registerGestaoM05Routes(mounted, {
        authorization: m05,
        now,
        hubOrigin: input.hub.hubOrigin,
        sessionOwnerId: (req) => {
          const id = readAdminSession(req.get("cookie"));
          const session = input.clientSessions.find(id, now());
          return session?.owner.hubClientId ?? null;
        },
      });
    },
    m06CredentialSurface: credentials.m06CredentialSurface,
    t01PersonaTools: persona.t01PersonaTools,
    t02OwnerTools: credentials.t02OwnerTools,
    q01Coverage: () => undefined,
    i01Isolated: (mounted) => {
      mounted.use("/api/i01", rejectUnlessBrowserOrigin(origin));
      mounted.get("/api/i01/health", (_req, res) => {
        res.json({
          isolated: true,
          managementRoutesMounted: false,
          sharedHubReplicaCache: false,
          origin,
        });
      });
      mounted.get("/api/admin/personas", async (req, res) => {
        const id = readAdminSession(req.get("cookie"));
        const session = input.clientSessions.find(id, now());
        if (!session) {
          throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão administrativa expirada.");
        }
        const listed = input.listPersonas
          ? await input.listPersonas(session.owner.hubClientId)
          : [];
        res.json({ personas: listed });
      });
    },
  });
  registerPersonaSetupRoutes(app, persona.setups, origin);
  registerIsolatedGestaoSpa(app);

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof GestaoFailure || error instanceof GestaoOwnerFailure) {
      res.status(error.httpStatus).json({
        error: {
          ...error.toErro(),
          message: error.message,
        },
      });
      return;
    }
    next(error);
  });
  app.use(gestaoPedidosErrorHandler);
  app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "type" in error &&
      error.type === "entity.too.large" &&
      "status" in error &&
      error.status === 413
    ) {
      res.status(413).json({
        error: {
          code: "REQUEST_TOO_LARGE",
          message:
            "A solicitação excede o limite de 64 KiB. Reduza o conteúdo antes de enviar. Nenhuma alteração foi aplicada.",
        },
      });
      return;
    }
    if (error instanceof PersonaV2Error) {
      res.status(gestaoFonteHttpStatus(error)).json({
        error: { code: gestaoFonteHttpCode(error), message: error.message },
      });
      return;
    }
    if (error instanceof DomainError) {
      res.status(error.code === "UNAUTHENTICATED" ? 401 : 409).json({
        error: { code: error.code },
      });
      return;
    }
    if (LOGIN_PATHS.has(req.path.replace(/\/$/, "") || "/")) {
      next(error);
      return;
    }
    next(error);
  });
  return { app, gestao, pedidos, cadastro, bridge, persona, m05 };
}

export function gestaoI01MountsManagementRoutes(app: Express): boolean {
  const stack = app.router.stack as readonly { route?: { path?: string } }[];
  return stack.some((layer) => (layer.route?.path ?? "").includes("/management/"));
}
