import { randomUUID, createHash } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import {
  GESTAO_ACTIONS,
  GESTAO_AUTHORIZATION_METADATA_PATH,
  GESTAO_OAUTH_ISSUER_PATH,
  GESTAO_OAUTH_SCOPE,
  GESTAO_RESOURCE_METADATA_PATH,
} from "../../application/persona-v2/gestao-catalog.js";
import type { GestaoOAuth } from "../../application/persona-v2/gestao-oauth.js";
import { globalAction } from "../../application/persona-v2/gestao-global-admin.js";
import {
  directoryAction,
  directoryLabels,
  directoryDependency,
  directoryPreparation,
} from "../../application/persona-v2/gestao-directory-tools.js";
import {
  ownerClientAction,
  ownerClientPreparation,
  ownerClientsOnly,
} from "../../application/persona-v2/gestao-owner-clients.js";
import { OAuthError } from "../../domain/errors/oauth-error.js";
import { gestaoConsentSelectionV1Schema } from "../../domain/persona-v2/gestao-persistence.js";
import { browserPage, escapeHtml, hiddenField } from "./browser-page.js";
import { consentScript, consentStyle } from "./persona-v2-consent-ui.js";
import { createRateLimiter } from "./rate-limit.js";
import type { LoggerPort } from "../../domain/ports/logger.port.js";
import type { GestaoWebSessions } from "../../application/persona-v2/gestao-web-sessions.js";
import { profileCookieName, readOpaqueSessionId } from "./profile-cookies.js";

/** Register only after management browser origin, session and CSRF checks. */
export function registerOwnerOAuthConnectionRoutes(
  app: Express,
  oauth: GestaoOAuth,
  gestao: GestaoWebSessions,
  secure: boolean,
): void {
  const connections = async (req: Request, revokeId?: string) => {
    const id = readOpaqueSessionId(req.get("cookie"), profileCookieName("gestao", secure));
    const actor = await gestao.readGestao(id);
    return gestao.readAsOwner(id, () => oauth.connections(actor, revokeId));
  };
  app.get("/api/gestao/oauth/conexoes", async (req, res) => {
    res.json({ connections: await connections(req) });
  });
  app.post("/api/gestao/oauth/conexoes/:connectionId/revogar", async (req, res) => {
    z.strictObject({}).parse(req.body);
    await connections(req, z.uuid().parse(req.params.connectionId));
    res.status(204).end();
  });
}

const oauthCookie = (origin: string): { readonly name: string; readonly secure: boolean } => {
  const secure = origin.startsWith("https:");
  return {
    name: secure ? "__Host-gestao_oauth_v2" : "gestao_oauth_v2",
    secure,
  };
};
const scalar = z.string().max(4096);
const params = z
  .record(z.string().max(100), scalar)
  .refine((value) => Object.keys(value).length <= 20);
const cookie = (req: Request, name: string): string => {
  const values = (req.get("cookie") ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(`${name}=`));
  return values.length === 1 ? values[0]!.slice(name.length + 1) : "";
};
const page = (body: string): string =>
  browserPage({ title: "Conectar gestão ao ChatGPT", product: "Se7e — Gestão", body });

const actionLabel = (id: string): string => {
  if (id === "listar_meus_agentes") return "Consultar meus agentes";
  if (id === "listar_solicitacoes_recebidas") return "Consultar pedidos de acesso recebidos";
  if (id === "preparar_decisao_de_acesso") return "Preparar um pedido para revisão humana";
  if (id === "listar_meus_clientes") return "Listar meus clientes";
  if (id === "consultar_meu_cliente") return "Consultar detalhes de um cliente";
  if (id === "listar_clientes_do_agente")
    return "Listar clientes vinculados aos agentes selecionados";
  if (id === "preparar_manutencao_cliente")
    return "Preparar aprovação, recusa, bloqueio ou reativação de um cliente";
  if (id === "preparar_revogacao_acesso")
    return "Preparar revogação de acesso de um cliente ao agente";
  if (directoryAction(id)) return directoryLabels[id];
  if (id === "consultar_catalogo_global") return "Catálogo global dos agentes selecionados";
  if (id === "listar_agentes_de_usuario") return "Identificar agentes selecionados por usuário";
  if (id === "preparar_status_usuario")
    return "Preparar bloqueio ou reativação de qualquer outro usuário para revisão humana";
  if (id === "preparar_desativacao_agente")
    return "Preparar inativação dos agentes selecionados para revisão humana";
  if (id === "consultar_metricas_do_hub") return "Consultar resumo global de autenticação";
  return id;
};

const reviewHint = (action: string): string => {
  const dependency = directoryDependency(action);
  if (dependency) return "Selecione também a opção “" + directoryLabels[dependency] + "”.";
  if (action === "preparar_decisao_de_acesso")
    return "Selecione também a consulta de pedidos recebidos.";
  if (action === "preparar_manutencao_cliente")
    return "Selecione também a consulta de detalhes de um cliente.";
  if (action === "preparar_revogacao_acesso")
    return "Selecione também a listagem de clientes vinculados aos agentes.";
  return "";
};

const isPreparation = (action: string): boolean =>
  directoryPreparation(action) ||
  ownerClientPreparation(action) ||
  ["preparar_decisao_de_acesso", "preparar_status_usuario", "preparar_desativacao_agente"].includes(
    action,
  );

function managementScope(actions: readonly string[]): string {
  if (actions.some(globalAction)) {
    return (
      "<h2>Administração global</h2>" +
      (actions.some(directoryAction)
        ? "<p>Diretório de contas, auditoria e avisos abrangem a instância. Os agentes ficam restritos à seleção. Para usar essas ferramentas autorize o token em Tokens e conexões durante a sessão do administrador. Alterações exigem confirmação no navegador.</p>"
        : "") +
      (actions.some(
        (action) => action === "preparar_status_usuario" || action === "consultar_metricas_do_hub",
      )
        ? "<p>A consulta de métricas e a preparação de mudanças em usuários, quando autorizadas, abrangem toda a instância. A seleção de agentes não limita essas permissões.</p>"
        : "")
    );
  }
  return (
    "<h2>Gestão do proprietário</h2>" +
    (actions.some((action) => ownerClientsOnly([action]))
      ? "<p>A gestão dos cadastros abrange todos os seus clientes. O acesso exclusivo a cadastros dispensa a seleção de agentes.</p>"
      : "")
  );
}

function reviewChoices(actions: readonly string[]): string {
  if (!actions.length) return "";
  return (
    '<fieldset class="section"><legend>Revisão opcional</legend><p>A IA poderá preparar estas mudanças. Cada decisão exige sua confirmação no navegador.</p>' +
    actions
      .map(
        (action) =>
          `<label class="choice"><input type="checkbox" name="actions" value="${escapeHtml(action)}"><span>${escapeHtml(actionLabel(action))}</span></label>` +
          (reviewHint(action) ? `<p class="hint">${reviewHint(action)}</p>` : ""),
      )
      .join("") +
    "</fieldset>"
  );
}

const choiceGroup = (title: string, name: string, items: readonly string[]): string =>
  `<details class="consent-group" ${items.length ? "open" : ""}><summary>${title} · ${items.length}</summary><fieldset class="section" data-choice-group><legend>${title}</legend>${
    items.length
      ? `<div class="bulk" hidden><button type="button" class="secondary" data-select="all">Marcar todos</button><button type="button" class="secondary" data-select="none">Desmarcar todos</button><span class="hint" data-count aria-live="polite"></span></div>` +
        items
          .map(
            (id) =>
              `<label class="choice"><input type="checkbox" name="${name}" value="${escapeHtml(id)}"><span>${escapeHtml(actionLabel(id))}</span></label>`,
          )
          .join("")
      : '<p class="hint">Nenhuma concessão disponível neste token.</p>'
  }</fieldset></details>`;

export const gestaoAuthorizationMetadata = (
  issuer: string,
): Record<string, string | boolean | readonly string[]> => ({
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  revocation_endpoint: `${issuer}/revoke`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  scopes_supported: [GESTAO_OAUTH_SCOPE],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});

export const gestaoResourceMetadata = (
  resource: string,
  issuer: string,
): Record<string, string | readonly string[]> => ({
  resource,
  authorization_servers: [issuer],
  scopes_supported: [GESTAO_OAUTH_SCOPE],
  bearer_methods_supported: ["header"],
  resource_name: "Se7e — Gestão",
});

export const registerGestaoOAuthRoutes = (
  app: Express,
  oauth: GestaoOAuth,
  logger?: LoggerPort,
): void => {
  const { issuer, resource } = oauth.policy;
  const origin = new URL(issuer).origin;
  const cookieOpts = oauthCookie(origin);
  const root = GESTAO_OAUTH_ISSUER_PATH;
  const route =
    (action: (req: Request, res: Response) => Promise<void> | void) =>
    async (req: Request, res: Response) => {
      try {
        if (
          req.get("host") !== new URL(origin).host ||
          (req.get("origin") && req.get("origin") !== origin)
        ) {
          throw new OAuthError("invalid_request", 403);
        }
        if (req.method === "POST" && !req.is("application/x-www-form-urlencoded")) {
          throw new OAuthError("invalid_request", 415);
        }
        await action(req, res);
      } catch (error) {
        const known = error instanceof OAuthError;
        res.status(known ? error.status : error instanceof z.ZodError ? 400 : 503);
        const code = known
          ? error.code
          : error instanceof z.ZodError
            ? "invalid_request"
            : "temporarily_unavailable";
        const supportId = randomUUID();
        res.setHeader("X-Support-Id", supportId);
        const stage = req.path.endsWith("/token")
          ? (req.body as { grant_type?: unknown } | undefined)?.grant_type === "refresh_token"
            ? "refresh"
            : "token"
          : req.path.endsWith("/revoke")
            ? "revoke"
            : "authorization";
        logger?.warn("gestao oauth failed", {
          supportId,
          stage,
          errorCode: code,
          status: res.statusCode,
        });
        if (req.path.endsWith("/token") || req.path.endsWith("/revoke")) {
          res.json({ error: code });
        } else {
          res
            .type("html")
            .send(
              page(
                `<p role="alert">${res.statusCode >= 500 ? "Serviço temporariamente indisponível. Aguarde antes de continuar." : "Conexão não concluída. Confira a solicitação no navegador."} Atendimento: ${supportId}</p>`,
              ),
            );
        }
      }
    };
  app.get(
    GESTAO_RESOURCE_METADATA_PATH,
    route((_req, res) => {
      res.json(gestaoResourceMetadata(resource, issuer));
    }),
  );
  app.get(
    GESTAO_AUTHORIZATION_METADATA_PATH,
    route((_req, res) => {
      res.json(gestaoAuthorizationMetadata(issuer));
    }),
  );
  app.use(
    root,
    createRateLimiter({ windowMs: 60000, max: 60 }),
    express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 2000 }),
    (_req, res, next) => {
      res.set({
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      });
      next();
    },
  );
  app.get(
    `${root}/authorize`,
    route(async (req, res) => {
      const result = await oauth.begin(params.parse(req.query));
      res.cookie(cookieOpts.name, result.nonce, {
        secure: cookieOpts.secure,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 900000,
      });
      res
        .type("html")
        .send(
          page(
            `<p>Informe o token administrativo somente neste formulário. Ele não acessa skills, fontes nem SQL.</p><p>Cliente: ${escapeHtml(result.clientId)}</p><form method="post" action="${root}/authenticate">${hiddenField("transaction", result.id)}${hiddenField("csrf", result.csrf)}<label>Token de gestão <input type="password" name="token" autocomplete="off" maxlength="256" required></label><button type="submit">Revisar conexão</button></form>`,
          ),
        );
    }),
  );
  app.post(
    `${root}/authenticate`,
    route(async (req, res) => {
      if (req.get("origin") !== origin) {
        throw new OAuthError("invalid_request", 403);
      }
      const body = z
        .strictObject({ transaction: scalar, csrf: scalar, token: z.string().min(1).max(256) })
        .parse(req.body);
      const result = await oauth.authenticate(
        body.transaction,
        cookie(req, cookieOpts.name),
        body.csrf,
        body.token,
      );
      res.set(
        "Content-Security-Policy",
        `default-src 'none'; script-src 'sha256-${createHash("sha256").update(consentScript).digest("base64")}'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self' ${new URL(result.redirectUri).origin}; frame-ancestors 'none'; base-uri 'none'`,
      );
      const actions = result.selection.actions.filter(
        (action) =>
          (GESTAO_ACTIONS as readonly string[]).includes(action) ||
          (oauth.ownerOnly && (globalAction(action) || ownerClientAction(action))),
      );
      const optionalReview = oauth.ownerOnly ? reviewChoices(actions.filter(isPreparation)) : "";
      const choices = optionalReview ? actions.filter((name) => !isPreparation(name)) : actions;
      const requireAgent = actions.some((action) => ownerClientsOnly([action]))
        ? "Escolha ao menos uma ação. Para incluir qualquer outra função além dos cadastros, selecione também um agente."
        : "Escolha ao menos uma ação e um agente.";
      res
        .type("html")
        .send(
          page(
            `<style>${consentStyle}</style><p class="hint">Etapa 2 de 2 · Revise o acesso de gestão</p>` +
              (oauth.ownerOnly ? managementScope(actions) : "") +
              `<p>Nenhum item começa selecionado. ${oauth.ownerOnly ? requireAgent : "A omissão deixa a conexão sem poder sobre a ação."}</p>` +
              `<p class="client">Aplicativo solicitante · ${escapeHtml(result.clientId)}</p><form method="post" action="${root}/consent">` +
              hiddenField("transaction", body.transaction) +
              hiddenField("csrf", result.csrf) +
              (choices.length || !optionalReview
                ? choiceGroup("Ações de gestão", "actions", choices)
                : "") +
              optionalReview +
              (oauth.ownerOnly && ownerClientsOnly(actions)
                ? ""
                : choiceGroup("Agentes", "agentIds", result.selection.agentIds)) +
              `<div class="actions"><button name="confirmed" value="yes" type="submit">Confirmar conexão</button><button class="secondary" name="confirmed" value="no" type="submit" formnovalidate>Cancelar</button></div></form><script>${consentScript}</script>`,
          ),
        );
    }),
  );
  app.post(
    `${root}/consent`,
    route(async (req, res) => {
      if (req.get("origin") !== origin) {
        throw new OAuthError("invalid_request", 403);
      }
      const ids = z
        .union([z.string().min(1).max(100), z.array(z.string().min(1).max(100)).max(1000)])
        .transform((v) => (typeof v === "string" ? [v] : v))
        .default([]);
      const body = z
        .strictObject({
          transaction: scalar,
          csrf: scalar,
          confirmed: z.enum(["yes", "no"]),
          actions: ids,
          agentIds: ids,
        })
        .parse(req.body);
      const location = await oauth.consent(
        body.transaction,
        cookie(req, cookieOpts.name),
        body.csrf,
        body.confirmed === "yes"
          ? gestaoConsentSelectionV1Schema.parse({
              accountLinkIds: [],
              actions: body.actions,
              agentIds: body.agentIds,
            })
          : null,
      );
      res.clearCookie(cookieOpts.name, {
        secure: cookieOpts.secure,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
      res.set("Referrer-Policy", "no-referrer");
      res.set(
        "Content-Security-Policy",
        `default-src 'none'; form-action 'self' ${new URL(location).origin}; frame-ancestors 'none'; base-uri 'none'`,
      );
      res.redirect(303, location);
    }),
  );
  for (const action of ["token", "revoke"] as const) {
    app.post(
      `${root}/${action}`,
      route(async (req, res) => {
        const body = params.parse(req.body);
        if (
          req.get("authorization") ||
          body.client_secret !== undefined ||
          body.client_assertion !== undefined
        ) {
          throw new OAuthError("invalid_client");
        }
        if (action === "token") {
          res.json(await oauth.token(body));
        } else {
          await oauth.revokeToken(body);
          res.status(200).end();
        }
      }),
    );
  }
};
