import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { GESTAO_PEDIDOS_PATHS } from "../../src/application/persona-v2/gestao-pedidos-rotas.js";
import { GESTAO_OWNER_INSTRUCTIONS } from "../../src/application/persona-v2/gestao-owner-instructions.js";
import { gestaoOwnerHumanConfirmPath } from "../../src/infrastructure/mcp/gestao-owner-tools-http.js";
import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import {
  GESTAO_AUTHORIZATION_METADATA_PATH,
  GESTAO_MCP_PATH,
  GESTAO_OAUTH_SCOPE,
  GESTAO_RESOURCE_METADATA_PATH,
} from "../../src/application/persona-v2/gestao-catalog.js";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
} from "../helpers/gestao-q01/identities.js";
import { createGestaoI01Fixture, GESTAO_I01_HOST_HEADERS } from "../helpers/gestao-i01/app.js";

const origin = GESTAO_I01_HOST_HEADERS;
const password = GESTAO_Q01_USERS.agentOwner.password;

const rpc = (method: string, params?: Record<string, unknown>) => ({
  jsonrpc: "2.0" as const,
  id: 1,
  method,
  ...(params ? { params } : {}),
});

async function loginGestao(
  app: ReturnType<typeof request.agent>,
  email: string,
): Promise<{ csrf: string }> {
  const response = await app.post("/api/gestao/login").set(origin).send({ email, password });
  expect(response.status).toBe(200);
  return { csrf: response.body.csrfToken as string };
}

async function loginClient(
  app: ReturnType<typeof request.agent>,
  email: string,
): Promise<{ csrf: string }> {
  const response = await app.post("/api/admin/login").set(origin).send({ email, password });
  expect(response.status).toBe(200);
  return { csrf: response.body.csrfToken as string };
}

describe("I01 M06 credencial e T02 catálogo do titular", () => {
  it("produção permanece no-op; isolado descobre OAuth de gestão e o catálogo T02", async () => {
    expect(PRODUCTION_GESTAO_HOOKS.m06CredentialSurface).toBeUndefined();
    expect(PRODUCTION_GESTAO_HOOKS.t02OwnerTools).toBeUndefined();
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).toContain("PRODUCTION_GESTAO_HOOKS");
    expect(production).not.toMatch(/m06CredentialSurface\s*:/);
    expect(production).not.toMatch(/t02OwnerTools\s*:/);
    expect(production).not.toContain("/management/");

    const { runtime } = createGestaoI01Fixture();
    const agent = request.agent(runtime.app);
    const resource = await agent.get(GESTAO_RESOURCE_METADATA_PATH).set(origin);
    expect(resource.status).toBe(200);
    expect(resource.body.scopes_supported).toEqual([GESTAO_OAUTH_SCOPE]);
    const as = await agent.get(GESTAO_AUTHORIZATION_METADATA_PATH).set(origin);
    expect(as.status).toBe(200);
    expect(as.body.authorization_endpoint).toContain("/oauth/gestao/authorize");
    const gestao = await loginGestao(agent, GESTAO_Q01_USERS.agentOwner.email);
    const issued = await agent
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        name: "Token administrativo",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: [
          "listar_meus_agentes",
          "listar_solicitacoes_recebidas",
          "preparar_decisao_de_acesso",
        ],
        agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
      });
    expect(issued.status).toBe(201);
    expect(issued.body.bearer).toEqual(expect.any(String));
    const listed = await agent
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer}`)
      .send(rpc("tools/list"));
    expect(listed.status).toBe(200);
    expect((listed.body.result.tools as { name: string }[]).map((tool) => tool.name)).toEqual([
      "listar_meus_agentes",
      "listar_solicitacoes_recebidas",
      "preparar_decisao_de_acesso",
    ]);
    const initialized = await agent
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer}`)
      .send(rpc("initialize"));
    expect(initialized.body.result.instructions).toBe(GESTAO_OWNER_INSTRUCTIONS);
  });

  it("ações vazias são zero poder; agentIds vazio é zero agentes", async () => {
    const { runtime } = createGestaoI01Fixture();
    const owner = request.agent(runtime.app);
    const gestao = await loginGestao(owner, GESTAO_Q01_USERS.agentOwner.email);
    const emptyPower = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        name: "Zero",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: [],
        agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
      });
    expect(emptyPower.status).toBe(201);
    const none = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${emptyPower.body.bearer}`)
      .send(rpc("tools/list"));
    expect(none.body.result.tools).toEqual([]);
    const zeroAgents = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        name: "Sem agentes",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas"],
        agentIds: [],
      });
    const inbox = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${zeroAgents.body.bearer}`)
      .send(rpc("tools/call", { name: "listar_solicitacoes_recebidas", arguments: {} }));
    expect(inbox.body.result.isError).toBe(false);
    expect(inbox.body.result.structuredContent.total).toBe(0);
    expect(inbox.body.result.structuredContent.items).toEqual([]);
  });

  it("Bearer e JWT não decidem; POST humano usa confirmHumanDecision com prazo de 15 min", async () => {
    const { runtime } = createGestaoI01Fixture();
    const client = request.agent(runtime.app);
    const owner = request.agent(runtime.app);
    const sul = await loginClient(client, GESTAO_Q01_CLIENTS.filialSul.email);
    const asked = await client
      .post(GESTAO_PEDIDOS_PATHS.pedidos(GESTAO_Q01_CLIENTS.filialSul.id))
      .set(origin)
      .set("x-csrf-token", sul.csrf)
      .send({
        attemptId: randomUUID(),
        agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(asked.status).toBe(200);
    const gestao = await loginGestao(owner, GESTAO_Q01_USERS.agentOwner.email);
    const issued = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        name: "Operador",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: [
          "listar_meus_agentes",
          "listar_solicitacoes_recebidas",
          "preparar_decisao_de_acesso",
        ],
        agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
      });
    const jwt = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", "Bearer eyJhbGciOiJub25lIn0.e30.e30")
      .send(rpc("tools/list"));
    expect(jwt.status).toBe(403);
    const pending = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer}`)
      .send(rpc("tools/call", { name: "listar_solicitacoes_recebidas", arguments: {} }));
    const item = (
      pending.body.result.structuredContent.items as { requestId: string; revision: number }[]
    )[0];
    expect(item?.requestId).toEqual(expect.any(String));
    const sneak = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: {
            requestId: item!.requestId,
            expectedRevision: item!.revision,
            action: "approve",
          },
        }),
      );
    expect(sneak.body.result.isError).toBe(true);
    expect(sneak.body.result.structuredContent.message).toMatch(/navegador/);
    const confirmPath = gestaoOwnerHumanConfirmPath(item!.requestId);
    const withoutPrep = await owner
      .post(confirmPath)
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        attemptId: randomUUID(),
        expectedRevision: item!.revision,
        action: "approve",
      });
    expect(withoutPrep.status).toBe(403);
    expect(withoutPrep.body.error.code).toBe("GESTAO_FORBIDDEN");
    const prepared = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer}`)
      .send(
        rpc("tools/call", {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: item!.requestId, expectedRevision: item!.revision },
        }),
      );
    expect(prepared.body.result.isError).toBe(false);
    expect(prepared.body.result.structuredContent.nextAction).toBe("confirmar_no_navegador");
    const bearerDecide = await owner
      .post(confirmPath)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer}`)
      .send({
        attemptId: randomUUID(),
        expectedRevision: item!.revision,
        action: "approve",
      });
    expect(bearerDecide.status).toBe(403);
    const decided = await owner
      .post(confirmPath)
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        attemptId: randomUUID(),
        expectedRevision: item!.revision,
        action: "approve",
      });
    expect(decided.status).toBe(200);
    expect(decided.body.estado).toBe("approved");
  });
});
