import { registerClientServices } from "../infrastructure/http/gestao-client-services.js";
import { registerGlobalAdmin } from "../infrastructure/http/gestao-global-admin.js";
import { createOwnerOAuth } from "./compose-gestao-owner-oauth.js";
import { registerBrowserAccounts } from "../infrastructure/http/gestao-browser-accounts.js";
import { registerBrowserRegistration } from "../infrastructure/http/gestao-browser-registration.js";
import type { PersonaOAuthClient } from "../domain/ports/persona-oauth.port.js";
import {
  registerGestaoOAuthRoutes,
  registerOwnerOAuthConnectionRoutes,
} from "../infrastructure/http/gestao-oauth.js";
import { registerPersonaAccountRoutes } from "../infrastructure/http/gestao-persona-accounts.js";
import type { ActionStore } from "../infrastructure/http/gestao-client-actions.js";
import type pg from "pg";
import { PostgresGestaoUserRepository } from "../infrastructure/persistence/persona-v2/gestao-user.js";
import { HubManagementGrants } from "../infrastructure/plug-server/gestao-grants.adapter.js";
import { OwnerReadTokens } from "../application/persona-v2/gestao-owner-read-tokens.js";
import { registerOwnerReadTokenRoutes } from "../infrastructure/http/gestao-owner-read-tokens.js";
import { registerGestaoMcpRoutes } from "../infrastructure/mcp/gestao-http.js";
import { GestaoWebSessions } from "../application/persona-v2/gestao-web-sessions.js";
import { GestaoPedidos } from "../application/persona-v2/gestao-pedidos.js";
import { GestaoI01SessionBridge } from "../application/persona-v2/gestao-i01-sessions.js";
import { GestaoFonteCadastro } from "../application/persona-v2/gestao-fonte-cadastro.js";
import type { PersonaAdministration } from "../application/persona-v2/administration.js";
import { PersonaV2Error } from "../domain/persona-v2/model.js";
import type { LoggerPort } from "../domain/ports/logger.port.js";
import {
  createProfileTransport,
  type ProfileTransportRegistration,
} from "../infrastructure/http/persona-v2-profile-transport.js";
import { profileCookieName, readOpaqueSessionId } from "../infrastructure/http/profile-cookies.js";
import {
  registerGestaoPedidosRoutes,
  gestaoPedidosErrorHandler,
} from "../infrastructure/http/gestao-pedidos-http.js";
import { registerGestaoFonteRoutes } from "../infrastructure/http/gestao-fonte-http.js";
import { GestaoRestAdapter } from "../infrastructure/plug-server/gestao-rest.adapter.js";
import { GestaoOwnerReads } from "../infrastructure/plug-server/gestao-owner-reads.js";
import { HubGestaoAccessCycleAdapter } from "../infrastructure/plug-server/gestao-access-cycle.adapter.js";
import { MemoryGestaoSessions } from "../infrastructure/persistence/persona-v2/gestao-sessions.js";
import { createPostgresGestaoCadastroStore } from "../infrastructure/persistence/persona-v2/postgres-gestao-cadastro.js";

export function composeGestaoWeb(
  services: ConstructorParameters<typeof PersonaAdministration>[0],
  administration: PersonaAdministration,
  logger: LoggerPort,
  ownerPool?: pg.Pool,
  prepare = false,
  clients: Record<string, string[]> = {},
  client?: PersonaOAuthClient,
  actionStore?: ActionStore,
): ProfileTransportRegistration {
  const { now, crypto, sessions, repository } = services;
  if (!services.sourceVerifier) throw new Error("Verificador de fonte ausente");
  const hub = new GestaoRestAdapter(services.ownerAuth.hubOrigin, logger);
  const users = new MemoryGestaoSessions(crypto);
  const gestao = new GestaoWebSessions(crypto, now, hub, users, sessions);
  const transport = createProfileTransport({
    gestao,
    crypto,
    personaAccounts: true,
    ownerPrepareDecision: !!ownerPool && prepare,
    ownerOAuth: !!ownerPool && Object.keys(clients).length > 0,
    ownerTokens: !!ownerPool,
    ownerReadOnly: !!ownerPool,
    reads: new GestaoOwnerReads(hub.hubOrigin),
  });
  const bridge = new GestaoI01SessionBridge({
    now,
    gestao,
    userSessions: users,
    clientSessions: sessions,
    // Only the live profile verified in resolveAccount below can reach this bridge.
    displayName: (id) => id,
  });
  const scoped = {
    require: async (id: string, profile: "cliente" | "gestao") => {
      if (profile === "gestao") await gestao.readGestao(id);
      else await administration.validateSession(id);
      return bridge.require(id, profile);
    },
    resolveAccount: async (...args: Parameters<typeof bridge.resolveAccount>) => {
      const account = await bridge.resolveAccount(...args);
      if (!account.hubAccessToken)
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão indisponível.");
      const identity = await hub.profile("client", account.hubAccessToken);
      if (identity.kind !== "client" || identity.clientId !== account.clientId || !identity.active)
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conta indisponível.");
      return account;
    },
  };
  const pedidos = new GestaoPedidos({
    sessions: scoped,
    cycle: new HubGestaoAccessCycleAdapter({
      hubOrigin: hub.hubOrigin,
      accessToken: () => {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Selecione uma conta.");
      },
    }),
  });
  const store = createPostgresGestaoCadastroStore(repository);
  const cadastro = new GestaoFonteCadastro({
    crypto,
    now,
    hubOrigin: hub.hubOrigin,
    sourceVerifier: services.sourceVerifier,
    store,
    validateSession: (id) => administration.validateSession(id),
    loadPersona: (id) =>
      repository.transaction({ personaIds: [id], tokenIds: [] }, (tx) => tx.findPersona(id)),
    listSources: (id) =>
      repository.transaction({ personaIds: [id], tokenIds: [] }, (tx) => tx.listSources(id)),
    sourceClientId: async (id, sourceId) =>
      (await store.sourceClient(id, sourceId))?.hubClientId ?? null,
    accountRefResolve: {
      resolve: async (sessionId, ref) => {
        const actor = await scoped.require(sessionId, "cliente");
        const account = await scoped.resolveAccount(actor, ref);
        return {
          clientId: account.clientId,
          accountRef: account.accountRef,
          active: account.status === "active",
        };
      },
    },
  });
  const clientSession = (id: string) => {
    const session = sessions.find(id, now());
    if (!session) throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão expirada.");
    const clientId = session.owner.hubClientId;
    return {
      profile: "client",
      actor: { kind: "client", id: clientId, displayName: "Titular", status: "active" },
      ownerAccount: {
        accountRef: clientId,
        clientId,
        role: "owner",
        status: "active",
        displayName: "Titular",
      },
      actingAccountRef: clientId,
      capabilities: ["F01", "F02", "F03", "F04", "F05", "F06"],
    };
  };
  return {
    ...transport,
    beforeAdminSession(app, ctx) {
      transport.beforeAdminSession(app, ctx);
      registerBrowserRegistration(app, ctx, hub.hubOrigin);
    },
    clientSession,
    afterAdminSession(app, ctx) {
      transport.afterAdminSession(app, ctx);
      app.get("/api/admin/sessao", async (req, res) => {
        const id = ctx.readAdminSession(req.get("cookie"));
        const { expiresAt } = await administration.validateSession(id);
        res.set("Cache-Control", "no-store").json({ ...clientSession(id), expiresAt });
      });
      registerClientServices(app, ctx, {
        origin: hub.hubOrigin,
        now,
        validateSession: (id) => administration.validateSession(id),
        current: (id) => sessions.find(id, now())?.owner.hubClientId,
      });
      registerPersonaAccountRoutes(app, ctx.readAdminSession, {
        ...(actionStore ? { actionStore } : {}),
        grants: new HubManagementGrants(hub.hubOrigin, ctx.origin),
        mcpOrigin: ctx.origin,
        repository,
        now,
        hubOrigin: hub.hubOrigin,
        current: (id, ownerId) => sessions.find(id, now())?.owner.id === ownerId,
        validateSession: (id) => administration.validateSession(id),
        resolve: async (id, ref) => scoped.resolveAccount(await scoped.require(id, "cliente"), ref),
      });
      let tokens: OwnerReadTokens | undefined;
      let oauth: ReturnType<typeof createOwnerOAuth> | undefined;
      if (ownerPool) {
        const userRepository = new PostgresGestaoUserRepository(ownerPool, crypto);
        tokens = new OwnerReadTokens(
          userRepository,
          crypto,
          new HubManagementGrants(hub.hubOrigin, ctx.origin),
          hub.hubOrigin,
          ctx.origin,
          now,
          prepare,
        );
        oauth = Object.keys(clients).length
          ? createOwnerOAuth({
              repository: userRepository,
              crypto,
              ownerReads: tokens,
              clients,
              hubOrigin: hub.hubOrigin,
              publicBaseUrl: ctx.origin,
              now,
              ...(client ? { client } : {}),
            })
          : undefined;
        if (oauth) {
          registerGestaoOAuthRoutes(app, oauth, logger);
          registerOwnerOAuthConnectionRoutes(app, oauth, gestao, ctx.secure);
        }
        registerOwnerReadTokenRoutes(app, tokens, gestao, ctx.secure);
        registerGestaoMcpRoutes(app, {
          publicBaseUrl: ctx.origin,
          ownerReads: tokens,
          ...(oauth ? { oauth } : {}),
          logger,
        });
      }
      registerBrowserAccounts(
        app,
        ctx,
        gestao,
        hub,
        undefined,
        undefined,
        tokens && prepare
          ? (id, review) => tokens.verifyClientReview(id, review, oauth)
          : undefined,
      );
      registerGlobalAdmin(
        app,
        gestao,
        hub.hubOrigin,
        ctx.origin,
        ctx.secure,
        crypto,
        tokens,
        oauth,
      );
      registerGestaoPedidosRoutes(app, {
        pedidos,
        ...(tokens && prepare ? { ownerReads: tokens } : {}),
        ...(oauth && prepare ? { oauth } : {}),
        session: (cookie, profile) =>
          profile === "cliente"
            ? ctx.readAdminSession(cookie)
            : readOpaqueSessionId(cookie, profileCookieName("gestao", ctx.secure)),
      });
      registerGestaoFonteRoutes(app, { cadastro, session: ctx.readAdminSession, administration });
      app.use(gestaoPedidosErrorHandler);
    },
  };
}
