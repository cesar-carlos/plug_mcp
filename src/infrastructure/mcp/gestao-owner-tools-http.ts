import { randomUUID } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import { GESTAO_OWNER_INSTRUCTIONS } from "../../application/persona-v2/gestao-owner-instructions.js";
import {
  GestaoOwnerFailure,
  type GestaoOwnerTools,
} from "../../application/persona-v2/gestao-owner-tools.js";
import type { GestaoOwnerPrincipal } from "../../domain/ports/gestao-owner-tools.port.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import { browserPage, escapeHtml, hiddenField } from "../http/browser-page.js";

const rpcSchema = z.strictObject({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1).max(200),
  params: z.unknown().optional(),
});

const jsonRpcResult = (id: string | number | null | undefined, result: unknown): unknown => ({
  jsonrpc: "2.0",
  id: id ?? null,
  result,
});

const jsonRpcError = (
  id: string | number | null | undefined,
  code: number,
  message: string,
  data?: unknown,
): unknown => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message, ...(data !== undefined ? { data } : {}) },
});

const toolPayload = (result: {
  isError: boolean;
  structured: Record<string, unknown>;
}): unknown => ({
  isError: result.isError,
  content: [{ type: "text", text: JSON.stringify(result.structured) }],
  structuredContent: result.structured,
});

export interface GestaoOwnerToolsHttpInput {
  readonly tools: GestaoOwnerTools;
  readonly resolvePrincipal: (
    bearer: string,
    resource: "manual" | "oauth",
  ) => Promise<GestaoOwnerPrincipal>;
  readonly mcpPath?: string;
  readonly oauthPath?: string;
}

const readBearer = (req: Request): string | null => {
  const header = req.get("authorization");
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
};

/**
 * JSON-RPC adapter for the owner catalog. M06 owns OAuth/Bearer issuance;
 * T02 only binds the runtime. Production compose does not mount this.
 */
export const registerGestaoOwnerToolRoutes = (
  app: Express,
  input: GestaoOwnerToolsHttpInput,
): void => {
  const mcpPath = input.mcpPath ?? "/mcp/gestao";
  const oauthPath = input.oauthPath ?? "/mcp/gestao/chatgpt";
  const handle = (resource: "manual" | "oauth") => async (req: Request, res: Response) => {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      res.status(405).end();
      return;
    }
    const bearer = readBearer(req);
    if (!bearer) {
      res.status(401).json({
        code: "GESTAO_AUTH_REQUIRED",
        message: "Credencial de gestão ausente.",
        supportId: randomUUID(),
        source: "mcp",
        stage: "auth",
        retry: false,
      });
      return;
    }
    let principal: GestaoOwnerPrincipal;
    try {
      principal = await input.resolvePrincipal(bearer, resource);
    } catch (error) {
      if (error instanceof GestaoOwnerFailure) {
        res.status(error.httpStatus).json({
          ...error.toErro(),
          source: "mcp",
          stage: "auth",
        });
        return;
      }
      throw error;
    }
    let rpc: z.infer<typeof rpcSchema>;
    try {
      rpc = rpcSchema.parse(req.body);
    } catch {
      res.status(400).json({
        code: "MCP_PROTOCOL_ERROR",
        message: "Pedido MCP inválido.",
        supportId: randomUUID(),
        source: "mcp",
        stage: "protocol",
      });
      return;
    }
    if (rpc.method === "notifications/initialized") {
      res.status(202).end();
      return;
    }
    if (rpc.method === "ping") {
      res.json(jsonRpcResult(rpc.id, {}));
      return;
    }
    if (rpc.method === "initialize") {
      res.json(
        jsonRpcResult(rpc.id, {
          protocolVersion: "2025-03-26",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "se7e-gestao", version: "0.2.0" },
          instructions: GESTAO_OWNER_INSTRUCTIONS,
        }),
      );
      return;
    }
    if (rpc.method === "tools/list") {
      try {
        res.json(jsonRpcResult(rpc.id, { tools: input.tools.listTools(principal) }));
      } catch (error) {
        if (error instanceof GestaoOwnerFailure) {
          res.status(error.httpStatus).json({
            ...error.toErro(),
            source: "mcp",
            stage: "tools",
          });
          return;
        }
        throw error;
      }
      return;
    }
    if (rpc.method === "tools/call") {
      const call = z
        .strictObject({
          name: z.string().min(1).max(200),
          arguments: z.unknown().optional(),
        })
        .safeParse(rpc.params);
      if (!call.success) {
        res.json(jsonRpcError(rpc.id, -32602, "Invalid params"));
        return;
      }
      const result = await input.tools.callTool(
        principal,
        call.data.name,
        call.data.arguments ?? {},
      );
      res.json(jsonRpcResult(rpc.id, toolPayload(result)));
      return;
    }
    res.json(jsonRpcError(rpc.id, -32601, "Method not found"));
  };
  app.all(mcpPath, (req, res, next) => {
    void handle("manual")(req, res).catch(next);
  });
  app.all(oauthPath, (req, res, next) => {
    void handle("oauth")(req, res).catch(next);
  });
};

const humanDecisionSchema = z.strictObject({
  attemptId: z.uuid(),
  expectedRevision: z.number().int().positive(),
  action: z.enum(["approve", "reject"]),
  publicRef: z.string().min(1).max(128).optional(),
});

export const gestaoOwnerHumanConfirmPath = (requestId: string): string =>
  `/api/gestao/pedidos/${requestId}/confirmacao`;

export const gestaoOwnerHumanConfirmHtmlPath = (requestId: string): string =>
  `/confirmacao/${requestId}`;

export interface GestaoOwnerHumanHttpInput {
  readonly tools: GestaoOwnerTools;
  readonly resolveHuman: (sessionId: string) => Promise<GestaoOwnerPrincipal>;
  readonly readSessionId: (cookie: string | undefined) => string;
}

const confirmationPage = (body: string, title = "Confirmar decisão de acesso"): string =>
  browserPage({ title, product: "Se7e — Gestão", body });

const confirmationForm = (input: {
  readonly requestId: string;
  readonly revision: number;
  readonly estado: string;
  readonly publicRef: string;
  readonly csrf: string;
  readonly attemptId: string;
  readonly expiresAt: string;
  readonly action: string;
}): string =>
  confirmationPage(
    `<p class="lead">Preparação humana de 15 minutos. GET não decide. A tool não aprova.</p>
<div class="card">
<p class="meta">Pedido</p>
<p class="client">${escapeHtml(input.requestId)}</p>
<p class="meta">Revisão ${escapeHtml(String(input.revision))} · estado ${escapeHtml(input.estado)}</p>
<p class="hint">Expira em ${escapeHtml(input.expiresAt)}.</p>
<form method="post" action="${input.action}">
${hiddenField("attemptId", input.attemptId)}
${hiddenField("expectedRevision", String(input.revision))}
${hiddenField("publicRef", input.publicRef)}
${hiddenField("csrf", input.csrf)}
<div class="actions">
<button type="submit" name="action" value="approve">Aprovar</button>
<button class="secondary" type="submit" name="action" value="reject">Recusar</button>
</div>
</form>
</div>`,
  );

const confirmationResult = (estado: string, requestId: string): string => {
  const approved = estado === "approved";
  const rejected = estado === "rejected";
  const tone = approved ? "ok" : rejected ? "notice" : "notice";
  const label = approved
    ? "Pedido aprovado."
    : rejected
      ? "Pedido recusado."
      : `Decisão registada: ${estado}.`;
  return confirmationPage(
    `<p class="${tone}" data-estado="${escapeHtml(estado)}" data-request-id="${escapeHtml(requestId)}">${escapeHtml(label)}</p>
<p class="hint">Esta confirmação usou a sessão User e a preparação de 15 minutos. Não passou por /decisao.</p>`,
    approved ? "Pedido aprovado" : rejected ? "Pedido recusado" : "Decisão registada",
  );
};

const confirmationError = (status: number, message: string, supportId: string): string =>
  confirmationPage(
    `<p class="notice" role="alert" data-estado="error">${escapeHtml(message)} Atendimento: ${escapeHtml(supportId)}</p>`,
    status >= 500 ? "Serviço indisponível" : "Confirmação não concluída",
  );

/**
 * Isolated User-session confirmation. JSON POST keeps /api/gestao/.../confirmacao.
 * HTML GET+POST /confirmacao/:id is the human page (click Aprovar/Recusar).
 * Calls confirmHumanDecision (15 min prep), never inbox.decideHuman or M03 /decisao.
 * Production compose does not mount this.
 */
export const registerGestaoOwnerHumanDecisionRoutes = (
  app: Express,
  input: GestaoOwnerHumanHttpInput,
): void => {
  const form = express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 50 });
  const sendHumanError = (res: Response, error: unknown, asHtml: boolean): boolean => {
    if (error instanceof GestaoOwnerFailure) {
      if (asHtml) {
        res
          .status(error.httpStatus)
          .type("html")
          .send(confirmationError(error.httpStatus, error.message, error.supportId));
        return true;
      }
      res.status(error.httpStatus).json({
        error: { ...error.toErro(), message: error.message },
      });
      return true;
    }
    if (error instanceof z.ZodError) {
      const supportId = randomUUID();
      if (asHtml) {
        res
          .status(400)
          .type("html")
          .send(confirmationError(400, "Pedido inválido.", supportId));
        return true;
      }
      res.status(400).json({
        error: { code: "GESTAO_VALIDATION", message: "Pedido inválido.", supportId, retry: false },
      });
      return true;
    }
    if (error instanceof PersonaV2Error) {
      const status = error.code === "ADMIN_SESSION_EXPIRED" ? 401 : 403;
      const supportId = randomUUID();
      if (asHtml) {
        res
          .status(status)
          .type("html")
          .send(confirmationError(status, "Entre no perfil Gestão do servidor.", supportId));
        return true;
      }
      res.status(status).json({
        error: { code: error.code, message: error.message, supportId, retry: false },
      });
      return true;
    }
    return false;
  };

  app.post("/api/gestao/pedidos/:requestId/confirmacao", async (req, res) => {
    try {
      const requestId = z.uuid().parse(req.params.requestId);
      const body = humanDecisionSchema.parse(req.body);
      const principal = await input.resolveHuman(input.readSessionId(req.get("cookie")));
      const comprovante = await input.tools.confirmHumanDecision(principal, {
        attemptId: body.attemptId,
        requestId,
        expectedRevision: body.expectedRevision,
        action: body.action,
        ...(body.publicRef ? { publicRef: body.publicRef } : {}),
      });
      res.json(comprovante);
    } catch (error) {
      if (!sendHumanError(res, error, false)) {
        throw error;
      }
    }
  });

  app.get("/confirmacao/:requestId", async (req, res) => {
    try {
      const requestId = z.uuid().parse(req.params.requestId);
      const principal = await input.resolveHuman(input.readSessionId(req.get("cookie")));
      const formInput = await input.tools.issueHumanConfirmationForm(principal, requestId);
      res
        .status(200)
        .set(
          "Content-Security-Policy",
          "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        )
        .type("html")
        .send(
          confirmationForm({
            ...formInput,
            action: gestaoOwnerHumanConfirmHtmlPath(requestId),
          }),
        );
    } catch (error) {
      if (!sendHumanError(res, error, true)) {
        throw error;
      }
    }
  });

  app.post("/confirmacao/:requestId", form, async (req, res) => {
    try {
      const requestId = z.uuid().parse(req.params.requestId);
      const body = z
        .strictObject({
          attemptId: z.uuid(),
          expectedRevision: z.coerce.number().int().positive(),
          action: z.enum(["approve", "reject"]),
          publicRef: z.string().min(1).max(128).optional(),
          csrf: z.string().uuid(),
        })
        .parse(req.body);
      const principal = await input.resolveHuman(input.readSessionId(req.get("cookie")));
      input.tools.assertHumanConfirmationCsrf(requestId, body.csrf);
      const comprovante = await input.tools.confirmHumanDecision(principal, {
        attemptId: body.attemptId,
        requestId,
        expectedRevision: body.expectedRevision,
        action: body.action,
        ...(body.publicRef ? { publicRef: body.publicRef } : {}),
      });
      res
        .status(200)
        .set(
          "Content-Security-Policy",
          "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        )
        .type("html")
        .send(confirmationResult(comprovante.estado, requestId));
    } catch (error) {
      if (!sendHumanError(res, error, true)) {
        throw error;
      }
    }
  });
};
