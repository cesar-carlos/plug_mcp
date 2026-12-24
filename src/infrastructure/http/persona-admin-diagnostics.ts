import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";
import type { OutgoingHttpHeaders, OutgoingHttpHeader } from "node:http";
import type { LoggerPort } from "../../domain/ports/logger.port.js";
import {
  adminBodyLimitBytes,
  isTokenWritePath,
} from "../../domain/persona-v2/admin-request-limits.js";

function routeLabel(req: Request): string {
  if (isTokenWritePath(req.path, req.method)) {
    if (/\/editar\/?$/i.test(req.path)) return "token.edit";
    if (/\/rotacionar\/?$/i.test(req.path)) return "token.rotate";
    return "token.issue";
  }
  if (
    /^\/api\/admin\/personas\/[0-9a-f-]{36}\/skills\/[0-9a-f-]{36}\/publicacao\/?$/i.test(req.path)
  )
    return "admin.skill.publication";
  if (/^\/api\/admin\/personas(?:\/|$)/i.test(req.path)) return "admin.personas";
  if (/^\/api\/admin\/contas(?:\/|$)/i.test(req.path)) return "admin.accounts";
  if (/^\/api\/gestao(?:\/|$)/i.test(req.path)) return "gestao.session";
  if (/^\/api\/admin(?:\/|$)/i.test(req.path)) return "admin.other";
  if (/^\/mcp(?:\/|$)/i.test(req.path)) return "mcp";
  if (/^\/(?:oauth|\.well-known)(?:\/|$)/i.test(req.path)) return "oauth";
  if (/^\/api(?:\/|$)/i.test(req.path)) return "api.other";
  if (/^\/app(?:\/|$)/i.test(req.path)) return "console";
  return "http.other";
}

/** Closed labels only: paths, queries, headers and bodies must never enter logs. */
function oauthEndpoint(path: string): { endpoint: string; method?: "GET" | "POST" } {
  const normalized = path.replace(/\/$/, "").toLowerCase();
  const endpoints: Record<string, [string, "GET" | "POST"]> = {
    "/.well-known/oauth-protected-resource/mcp/chatgpt": ["protected_resource", "GET"],
    "/.well-known/oauth-protected-resource": ["protected_resource_root", "GET"],
    "/.well-known/oauth-authorization-server": ["authorization_server", "GET"],
    "/.well-known/openid-configuration": ["openid_configuration", "GET"],
    "/oauth/persona-v2/authorize": ["authorize", "GET"],
    "/oauth/persona-v2/authenticate": ["authenticate", "POST"],
    "/oauth/persona-v2/consent": ["consent", "POST"],
    "/oauth/persona-v2/token": ["token", "POST"],
    "/oauth/persona-v2/revoke": ["revoke", "POST"],
  };
  const known = endpoints[normalized];
  if (known) return { endpoint: known[0], method: known[1] };
  if (normalized.startsWith("/.well-known/oauth-protected-resource/"))
    return { endpoint: "protected_resource_other" };
  if (normalized.startsWith("/.well-known/oauth-authorization-server/"))
    return { endpoint: "authorization_server_other" };
  return { endpoint: "unknown" };
}

/** Only fixed route labels, generated IDs and numeric transport metadata enter logs. */
export function adminRequestDiagnostics(
  logger?: LoggerPort,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    const requestId = randomUUID();
    const route = routeLabel(req);
    const oauth = route === "oauth" ? oauthEndpoint(req.path) : undefined;
    const administrative = /^\/api\/(?:admin|gestao)(?:\/|$)/i.test(req.path);
    const limitBytes = adminBodyLimitBytes(req.path, req.method);
    res.setHeader("X-Request-ID", requestId);
    res.setHeader("Cache-Control", "no-store");
    // Ignore caller IDs. Preserve an ID already assigned by the failing subsystem.
    const supportId = () => {
      const current = res.getHeader("X-Support-Id");
      const id =
        typeof current === "string" && /^[0-9a-f-]{36}$/i.test(current) ? current : requestId;
      res.setHeader("X-Support-Id", id);
      return id;
    };
    const json = res.json;
    res.json = function (body: unknown) {
      if (
        res.statusCode >= 400 &&
        administrative &&
        body &&
        typeof body === "object" &&
        "error" in body &&
        body.error &&
        typeof body.error === "object" &&
        !Array.isArray(body.error)
      ) {
        return json.call(this, { ...body, error: { ...body.error, supportId: supportId() } });
      }
      return json.call(this, body);
    };
    const writeHead = res.writeHead.bind(res);
    res.writeHead = function (
      status: number,
      messageOrHeaders?: string | OutgoingHttpHeaders | OutgoingHttpHeader[],
      headers?: OutgoingHttpHeaders | OutgoingHttpHeader[],
    ) {
      if (status >= 400) supportId();
      return typeof messageOrHeaders === "string"
        ? writeHead(status, messageOrHeaders, headers)
        : writeHead(status, messageOrHeaders);
    };
    res.once("finish", () => {
      if (res.statusCode < 400) return;
      logger?.warn("admin request rejected", {
        requestId,
        supportId: res.getHeader("X-Support-Id"),
        route,
        method: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(req.method)
          ? req.method
          : "OTHER",
        reason:
          res.statusCode === 404
            ? req.route
              ? "resource_unavailable"
              : "unmatched_route"
            : res.statusCode === 401 || res.statusCode === 403
              ? "access_rejected"
              : "request_failed",
        status: res.statusCode,
        ...(res.statusCode === 404 && oauth
          ? {
              oauthEndpoint: oauth.endpoint,
              oauthNotFoundCause: req.route
                ? "resource_unavailable"
                : oauth.method &&
                    req.method !== oauth.method &&
                    !(oauth.method === "GET" && req.method === "HEAD")
                  ? "method_not_expected"
                  : "handler_not_found",
            }
          : {}),
        limitBytes,
      });
    });
    next();
  };
}

export function requestSizeMetadata(error: unknown): Record<string, number> {
  if (typeof error !== "object" || error === null) return {};
  const fields: Record<string, number> = {};
  for (const [source, target] of [
    ["length", "declaredBytes"],
    ["received", "receivedBytes"],
    ["limit", "limitBytes"],
  ] as const) {
    const value = source in error ? (error as Record<string, unknown>)[source] : undefined;
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
      fields[target] = value;
  }
  return fields;
}
