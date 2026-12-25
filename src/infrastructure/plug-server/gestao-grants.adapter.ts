import type { AdminQuery } from "../../application/persona-v2/gestao-global-admin.js";
import type { ClientQuery } from "../../application/persona-v2/gestao-owner-clients.js";
import { grantAllowsAgentRequest } from "../../application/persona-v2/gestao/grant-authorization.js";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import { assertOpaqueManagementGrantProof } from "../../application/persona-v2/gestao/grant-proof.js";
import type {
  H03IssueReceiptV1,
  H03AccessPedido,
  H03VinculoGrantV1,
} from "../../application/persona-v2/gestao/h03-contract.js";

const requestFields = { attemptId: z.uuid(), agentId: z.uuid() };
const submission = z.union([
  z.strictObject({
    ...requestFields,
    action: z.enum(["primeiro_pedido_selecionados", "primeiro_pedido_novo_id"]),
  }),
  z.strictObject({
    ...requestFields,
    action: z.enum(["reenviar", "reabrir"]),
    requestId: z.uuid(),
    expectedRevision: z.int().positive(),
  }),
]);
const actions = z
  .array(
    z.enum([
      "consultar",
      "primeiro_pedido_selecionados",
      "primeiro_pedido_novo_id",
      "reenviar",
      "reabrir",
      "preparar_decisao",
      "consultar_clientes",
      "consultar_vinculos",
    ]),
  )
  .max(8);
const grant = z.object({
  grantId: z.uuid(),
  accountRef: z.string().min(1).max(150),
  clientId: z.uuid().nullable(),
  revision: z.int().positive(),
  agentIds: z.array(z.uuid()).max(100),
  actions,
  newIds: z.boolean(),
  expiresAt: z.iso.datetime(),
});
const issue = z.strictObject({
  attemptId: z.uuid(),
  profile: z.enum(["owner", "admin", "client"]),
  personaId: z.uuid().nullable(),
  agentIds: z.array(z.uuid()).max(100),
  actions,
  expiresAt: z.iso.datetime(),
  bindingRevision: z.int().positive(),
});
const agent = z.object({ agentId: z.uuid(), name: z.string().max(256) });
const request = z.object({
  agentId: z.uuid(),
  requestId: z.uuid(),
  estado: z.enum(["pending", "approved", "rejected", "expired", "revoked", "unknown"]),
});
const review = request.extend({
  revision: z.int().positive(),
  roundId: z.uuid(),
  estado: z.literal("pending"),
  reviewAllowed: z.literal(true),
});
const invalid = () =>
  new GestaoFailure(
    "GESTAO_FORBIDDEN",
    403,
    randomUUID(),
    "Concessão indisponível para esta conta.",
  );
const uncertain = () =>
  new GestaoFailure(
    "GESTAO_OUTCOME_UNKNOWN",
    503,
    randomUUID(),
    "Confira a concessão na conta de origem antes de continuar.",
  );
const paths = {
  client: "/client-auth/management-grants",
  owner: "/auth/management-grants",
  admin: "/auth/management-grants",
} as const;

interface GrantContext {
  readonly proof: string;
  readonly grant: H03VinculoGrantV1;
  readonly personaId: string | null;
}

export class HubManagementGrants {
  constructor(
    private readonly hubOrigin: string,
    private readonly mcpOrigin: string,
    private readonly send: typeof fetch = fetch,
  ) {
    for (const value of [hubOrigin, mcpOrigin]) {
      const url = new URL(value);
      if (
        url.origin !== value ||
        (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
      )
        throw invalid();
    }
  }

  async issue(
    access: string,
    clientId: string | null,
    input: z.input<typeof issue>,
  ): Promise<H03IssueReceiptV1> {
    const intent = issue.parse(input);
    if (
      (intent.actions.some((a) => a === "consultar_clientes" || a === "consultar_vinculos") &&
        (intent.profile !== "owner" ||
          !intent.actions.includes("consultar") ||
          (!intent.agentIds.length &&
            intent.actions.some((a) => a !== "consultar" && a !== "consultar_clientes")))) ||
      (intent.profile === "client") !== (intent.personaId !== null) ||
      (intent.profile === "client") !== (clientId !== null) ||
      Date.parse(intent.expiresAt) <= Date.now()
    )
      throw invalid();
    const raw = await this.call(paths[intent.profile], access, "POST", intent);
    const result = z
      .object({
        grantId: z.uuid(),
        proof: z.string().refine(assertOpaqueManagementGrantProof),
        grant,
      })
      .safeParse(raw);
    if (!result.success) throw uncertain();
    const value = result.data.grant;
    if (
      value.grantId !== result.data.grantId ||
      value.clientId !== clientId ||
      value.revision !== intent.bindingRevision ||
      value.agentIds.some((id) => !intent.agentIds.includes(id)) ||
      value.actions.some((action) => !intent.actions.includes(action)) ||
      value.newIds !== value.actions.includes("primeiro_pedido_novo_id") ||
      Date.parse(value.expiresAt) > Date.parse(intent.expiresAt)
    )
      throw uncertain();
    return result.data;
  }

  async list(access: string, profile: keyof typeof paths): Promise<readonly H03VinculoGrantV1[]> {
    return z.object({ items: z.array(grant) }).parse(await this.call(paths[profile], access, "GET"))
      .items;
  }

  async revoke(access: string, profile: keyof typeof paths, grantId: string): Promise<void> {
    await this.call(paths[profile] + "/" + z.uuid().parse(grantId), access, "DELETE");
  }

  agents(ctx: GrantContext, offset = 0, limit = 25): Promise<readonly z.infer<typeof agent>[]> {
    return this.page("agents", ctx, agent, offset, limit);
  }

  requests(
    ctx: GrantContext,
    offset = 0,
    limit = 25,
  ): Promise<readonly (z.infer<typeof request> & { revision?: number })[]> {
    const schema =
      ctx.grant.actions.includes("preparar_decisao") || ctx.grant.actions.includes("reenviar")
        ? request.extend({ revision: z.int().positive() })
        : request;
    return this.page("access-requests", ctx, schema, offset, limit);
  }

  async ownerClients(ctx: GrantContext, query: ClientQuery): Promise<unknown> {
    const scope = grant.parse(ctx.grant);
    if (
      scope.clientId !== null ||
      ctx.personaId !== null ||
      (!scope.agentIds.length &&
        scope.actions.some((a) => a !== "consultar" && a !== "consultar_clientes")) ||
      !scope.actions.includes("consultar") ||
      !scope.actions.includes("agentId" in query ? "consultar_vinculos" : "consultar_clientes") ||
      ("agentId" in query && !scope.agentIds.includes(query.agentId)) ||
      Date.parse(scope.expiresAt) <= Date.now()
    )
      throw invalid();
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) search.set(key, String(value));
    return this.call(
      "/management/owner-clients?" + search.toString(),
      ctx.proof,
      "GET",
      undefined,
      {
        "X-MCP-Grant-Id": scope.grantId,
        ...(scope.agentIds.length ? { "X-MCP-Agent-Ids": scope.agentIds.join(",") } : {}),
      },
    );
  }

  async admin(ctx: GrantContext, query: AdminQuery): Promise<unknown> {
    const scope = grant.parse(ctx.grant);
    if (
      scope.clientId ||
      ctx.personaId ||
      !scope.actions.includes("consultar") ||
      Date.parse(scope.expiresAt) <= Date.now()
    )
      throw invalid();
    return this.call(
      "/management/admin?" + new URLSearchParams(query).toString(),
      ctx.proof,
      "GET",
      undefined,
      {
        "X-MCP-Grant-Id": scope.grantId,
        ...(scope.agentIds.length ? { "X-MCP-Agent-Ids": scope.agentIds.join(",") } : {}),
      },
    );
  }
  async approvedRequest(
    ctx: GrantContext,
    agentId: string,
    requestId: string,
  ): Promise<H03AccessPedido & { approvedActive: true }> {
    const scope = grant.parse(ctx.grant);
    if (
      !scope.clientId ||
      !ctx.personaId ||
      !scope.actions.includes("consultar") ||
      !scope.agentIds.includes(agentId) ||
      !assertOpaqueManagementGrantProof(ctx.proof) ||
      Date.parse(scope.expiresAt) <= Date.now()
    )
      throw invalid();
    const data = await this.call(
      "/management/access-requests?offset=0&limit=1",
      ctx.proof,
      "GET",
      undefined,
      {
        "X-MCP-Grant-Id": scope.grantId,
        "X-MCP-Persona-Id": z.uuid().parse(ctx.personaId),
        "X-MCP-Agent-Ids": z.uuid().parse(agentId),
        "X-MCP-Approved-Request": z.uuid().parse(requestId),
      },
    );
    // An older Hub can ignore the new header. A normal listing is never approval evidence.
    const approved = z.strictObject({
      clientId: z.literal(scope.clientId),
      agentId: z.literal(agentId),
      requestId: z.literal(requestId),
      revision: z.int().positive(),
      roundId: z.uuid(),
      estado: z.literal("approved"),
      approvedActive: z.literal(true),
    });
    const result = z
      .strictObject({
        items: z.tuple([approved]),
        offset: z.literal(0),
        limit: z.literal(1),
        total: z.literal(1),
      })
      .parse(data);
    if (Date.parse(scope.expiresAt) <= Date.now()) throw invalid();
    return result.items[0];
  }
  async ownFirstRequest(
    ctx: GrantContext,
    agentId: string,
    attemptId: string,
  ): Promise<z.infer<typeof request>> {
    const scope = grant.parse(ctx.grant);
    const intent = {
      action: "primeiro_pedido_novo_id",
      agentId: z.uuid().parse(agentId),
      attemptId: z.uuid().parse(attemptId),
    } as const;
    if (
      !scope.clientId ||
      !ctx.personaId ||
      !scope.newIds ||
      !assertOpaqueManagementGrantProof(ctx.proof) ||
      !grantAllowsAgentRequest({ grant: scope, action: intent.action, agentIds: [agentId] }) ||
      Date.parse(scope.expiresAt) <= Date.now()
    )
      throw invalid();
    const data = await this.call(
      "/management/access-requests?offset=0&limit=1",
      ctx.proof,
      "GET",
      undefined,
      {
        "X-MCP-Grant-Id": scope.grantId,
        "X-MCP-Persona-Id": z.uuid().parse(ctx.personaId),
        "X-MCP-Agent-Ids": intent.agentId,
        "X-MCP-Attempt-Id": intent.attemptId,
      },
    );
    const result = z
      .strictObject({
        items: z.tuple([request.strict()]),
        offset: z.literal(0),
        limit: z.literal(1),
        total: z.literal(1),
      })
      .parse(data);
    if (result.items[0].agentId !== agentId || Date.parse(scope.expiresAt) <= Date.now())
      throw invalid();
    return result.items[0];
  }

  async review(ctx: GrantContext, requestId: string): Promise<z.infer<typeof review>> {
    if (ctx.grant.clientId !== null || !ctx.grant.actions.includes("preparar_decisao"))
      throw invalid();
    const rows = await this.page("access-requests", ctx, review, 0, 1, z.uuid().parse(requestId));
    if (rows.length !== 1 || rows[0]?.requestId !== requestId) throw invalid();
    return rows[0];
  }

  async submitRequest(
    ctx: GrantContext,
    input: z.input<typeof submission>,
  ): Promise<{
    attemptId: string;
    agentId: string;
    estado: "pending" | "debounced" | "lost_response";
    replayed: boolean;
  }> {
    const scope = grant.parse(ctx.grant);
    const intent = submission.parse(input);
    if (
      !assertOpaqueManagementGrantProof(ctx.proof) ||
      !scope.clientId ||
      !ctx.personaId ||
      Date.parse(scope.expiresAt) <= Date.now() ||
      (intent.action === "primeiro_pedido_novo_id" && !scope.newIds) ||
      !grantAllowsAgentRequest({ grant: scope, action: intent.action, agentIds: [intent.agentId] })
    )
      throw invalid();
    const data = await this.call("/management/access-requests", ctx.proof, "POST", intent, {
      "X-MCP-Grant-Id": scope.grantId,
      "X-MCP-Persona-Id": z.uuid().parse(ctx.personaId),
    });
    const result = z
      .strictObject({
        attemptId: z.literal(intent.attemptId),
        agentId: z.literal(intent.agentId),
        estado: z.enum(["pending", "debounced", "lost_response"]),
        replayed: z.boolean(),
      })
      .safeParse(data);
    if (
      !result.success ||
      Date.parse(scope.expiresAt) <= Date.now() ||
      (result.data.replayed && result.data.estado !== "lost_response")
    )
      throw uncertain();
    return result.data;
  }

  private async page<T extends { agentId: string }>(
    resource: "agents" | "access-requests",
    ctx: GrantContext,
    row: z.ZodType<T>,
    offset: number,
    limit: number,
    reviewRequest?: string,
  ): Promise<T[]> {
    const scope = grant.parse(ctx.grant);
    if (
      !assertOpaqueManagementGrantProof(ctx.proof) ||
      !scope.actions.includes("consultar") ||
      (scope.clientId !== null) !== (ctx.personaId !== null) ||
      Date.parse(scope.expiresAt) <= Date.now()
    )
      throw invalid();
    z.int().nonnegative().parse(offset);
    z.int().min(1).max(100).parse(limit);
    const data = await this.call(
      `/management/${resource}?offset=${offset}&limit=${limit}`,
      ctx.proof,
      "GET",
      undefined,
      {
        "X-MCP-Grant-Id": scope.grantId,
        ...(reviewRequest ? { "X-MCP-Review-Request": reviewRequest } : {}),
        ...(scope.agentIds.length ? { "X-MCP-Agent-Ids": scope.agentIds.join(",") } : {}),
        ...(ctx.personaId ? { "X-MCP-Persona-Id": z.uuid().parse(ctx.personaId) } : {}),
      },
    );
    const result = z
      .object({
        items: z.array(row).max(limit),
        offset: z.literal(offset),
        limit: z.literal(limit),
        total: z.int().nonnegative(),
      })
      .parse(data);
    if (
      result.items.some((item) => !scope.agentIds.includes(item.agentId)) ||
      Date.parse(scope.expiresAt) <= Date.now()
    )
      throw invalid();
    return result.items;
  }

  private async call(
    path: string,
    bearer: string,
    method: "GET" | "POST" | "DELETE",
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<unknown> {
    if (!bearer || path.startsWith("/management/") !== assertOpaqueManagementGrantProof(bearer))
      throw invalid();
    try {
      const response = await this.send(this.hubOrigin + "/api/v1" + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(6000),
        headers: {
          accept: "application/json",
          authorization: "Bearer " + bearer,
          "X-MCP-Origin": this.mcpOrigin,
          ...headers,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if ([401, 403, 404].includes(response.status)) throw invalid();
      if (response.status === 409)
        throw new GestaoFailure(
          "GESTAO_VERSION_CONFLICT",
          409,
          randomUUID(),
          "Recarregue as permissões.",
        );
      if (method === "DELETE" && response.status === 204) return undefined;
      if (method === "DELETE" || !response.ok || !response.body) throw uncertain();
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (!(chunk.value instanceof Uint8Array) || (bytes += chunk.value.length) > 262144) {
          await reader.cancel();
          throw uncertain();
        }
        chunks.push(chunk.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } catch (error) {
      if (error instanceof GestaoFailure) throw error;
      throw uncertain();
    }
  }
}
