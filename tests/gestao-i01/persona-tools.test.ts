import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { GESTAO_PEDIDOS_PATHS } from "../../src/application/persona-v2/gestao-pedidos-rotas.js";
import { GESTAO_MCP_PATH } from "../../src/application/persona-v2/gestao-catalog.js";
import { GESTAO_PERSONA_TOOL_NAMES } from "../../src/application/persona-v2/gestao/persona-tool-schemas.js";
import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { gestaoOwnerHumanConfirmPath } from "../../src/infrastructure/mcp/gestao-owner-tools-http.js";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
} from "../helpers/gestao-q01/identities.js";
import {
  createGestaoI01Fixture,
  GESTAO_I01_HOST_HEADERS,
  GESTAO_I01_ORIGIN,
  GESTAO_I01_PERSONA_ID,
} from "../helpers/gestao-i01/app.js";
import { parseMcpPayload, toolJson } from "../helpers/mcp-rpc.js";
import { trainingSource } from "../helpers/persona-v2-training.js";

const origin = GESTAO_I01_HOST_HEADERS;
const password = GESTAO_Q01_USERS.agentOwner.password;
const mcpAccept = "application/json, text/event-stream";

const rpc = (method: string, params?: Record<string, unknown>) => ({
  jsonrpc: "2.0" as const,
  id: 1,
  method,
  ...(params ? { params } : {}),
});

const toolNames = (payload: Record<string, unknown>): string[] => {
  const result = payload.result as { tools?: { name: string }[] } | undefined;
  return (result?.tools ?? []).map((tool) => tool.name);
};

const isToolError = (payload: Record<string, unknown>): boolean => {
  if (payload.error !== undefined) {
    return true;
  }
  const result = payload.result as { isError?: boolean } | undefined;
  return result?.isError === true;
};

const personaMcp = (
  agent: ReturnType<typeof request.agent>,
  bearer: string,
  method: string,
  params?: Record<string, unknown>,
): ReturnType<typeof agent.post> =>
  agent
    .post("/mcp")
    .set(origin)
    .set("Authorization", `Bearer ${bearer}`)
    .set("Accept", mcpAccept)
    .set("Content-Type", "application/json")
    .send(rpc(method, params));

async function loginGestao(
  app: ReturnType<typeof request.agent>,
  email: string,
): Promise<{ csrf: string }> {
  const response = await app.post("/api/gestao/login").set(origin).send({ email, password });
  expect(response.status).toBe(200);
  return { csrf: response.body.csrfToken as string };
}

describe("I01 T01 tools da persona no isolado", () => {
  it("produção recusa issue; isolado injecta só a origem da fixture", async () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(PRODUCTION_GESTAO_HOOKS.t01PersonaTools).toBeUndefined();
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).toContain("PRODUCTION_GESTAO_HOOKS");
    expect(production).not.toMatch(/t01PersonaTools\s*:/);
    expect(production).toMatch(
      /const gestaoPersona\s*=\s*config\.PERSONA_V2_MANAGEMENT_WEB\s*\?\s*new PersonaManagement/,
    );
    expect(production).not.toContain("compose-gestao-i01");
    expect(production).not.toContain("/management/");
    const isolated = readFileSync(resolve("src/composition/compose-gestao-i01.ts"), "utf8");
    expect(isolated).toMatch(/t01PersonaTools:/);

    const { runtime } = createGestaoI01Fixture();
    expect([...runtime.persona.origins]).toEqual([GESTAO_I01_ORIGIN]);
    const granted = await runtime.persona.issueClientGrant({
      clientId: GESTAO_Q01_CLIENTS.filialSul.id,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
    });
    expect(granted.proof.startsWith("mgv1_")).toBe(true);
    const foreignOrigin = await runtime.persona.grantService.issue({
      attemptId: randomUUID(),
      profile: "client",
      principalType: "client",
      principalId: GESTAO_Q01_CLIENTS.filialSul.id,
      personaId: GESTAO_I01_PERSONA_ID,
      origin: "https://mcp.example.test",
      actions: ["consultar"],
      agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
      expiresAt: new Date(Date.now() + 86_400_000),
      authorityVersion: 1,
      credentialsUpdatedAt: new Date(),
      bindingRevision: 1,
      actor: "human_session",
    });
    expect(foreignOrigin.ok).toBe(false);
  });

  it("T01 vive em /mcp; T02 continua dono de /mcp/gestao; Bearer não decide", async () => {
    const { runtime } = createGestaoI01Fixture();
    const client = request.agent(runtime.app);
    const granted = await runtime.persona.issueClientGrant({
      clientId: GESTAO_Q01_CLIENTS.filialSul.id,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
    });
    const listedRes = await personaMcp(client, granted.bearer, "tools/list");
    expect(listedRes.status).toBe(200);
    const names = toolNames(parseMcpPayload(listedRes));
    for (const name of GESTAO_PERSONA_TOOL_NAMES) {
      expect(names).toContain(name);
    }
    expect(names).toContain("iniciar_cadastro_fonte");
    expect(names).not.toContain("listar_meus_agentes");
    expect(names).not.toContain("preparar_decisao_de_acesso");
    const jwt = await personaMcp(client, "eyJhbGciOiJub25lIn0.e30.e30", "tools/list");
    expect(jwt.status).toBe(401);
    const owner = request.agent(runtime.app);
    const gestao = await loginGestao(owner, GESTAO_Q01_USERS.agentOwner.email);
    const issued = await owner
      .post("/api/gestao/tokens")
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        name: "Titular",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
        agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
      });
    const gestaoListed = await owner
      .post(GESTAO_MCP_PATH)
      .set(origin)
      .set("Authorization", `Bearer ${issued.body.bearer}`)
      .send(rpc("tools/list"));
    const gestaoNames = toolNames(gestaoListed.body);
    expect(gestaoNames).toEqual(
      expect.arrayContaining(["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"]),
    );
    expect(gestaoNames).toContain("listar_meus_agentes");
    for (const name of GESTAO_PERSONA_TOOL_NAMES) {
      expect(gestaoNames).not.toContain(name);
    }
    expect(gestaoNames).not.toContain("iniciar_cadastro_fonte");
    expect(GESTAO_PEDIDOS_PATHS.decisao("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1")).toContain(
      "/decisao",
    );
    expect(gestaoOwnerHumanConfirmPath("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1")).toContain(
      "/confirmacao",
    );
    const decided = runtime.persona.tools.decideByDelegatedProof(randomUUID());
    expect(decided.ok).toBe(false);
  });

  it("selectedGrantIds [] oculta tools; omissão ≠ vazio; chamada oculta recusada; um agente", async () => {
    const { runtime } = createGestaoI01Fixture();
    const client = request.agent(runtime.app);
    const empty = await runtime.persona.issueClientGrant({
      clientId: GESTAO_Q01_CLIENTS.filialSul.id,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
      selectedGrantIds: [],
    });
    const hiddenList = parseMcpPayload(await personaMcp(client, empty.bearer, "tools/list"));
    expect(
      toolNames(hiddenList).some((name) =>
        (GESTAO_PERSONA_TOOL_NAMES as readonly string[]).includes(name),
      ),
    ).toBe(false);
    const hiddenCall = parseMcpPayload(
      await personaMcp(client, empty.bearer, "tools/call", {
        name: "solicitar_acesso_agente",
        arguments: {
          accountRef: empty.accountRef,
          agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        },
      }),
    );
    expect(isToolError(hiddenCall)).toBe(true);

    const omitted = await runtime.persona.issueClientGrant({
      clientId: GESTAO_Q01_CLIENTS.matriz.id,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
      selectedGrantIds: "omit",
    });
    const omittedList = parseMcpPayload(await personaMcp(client, omitted.bearer, "tools/list"));
    expect(toolNames(omittedList)).toEqual(expect.arrayContaining([...GESTAO_PERSONA_TOOL_NAMES]));

    const live = await runtime.persona.issueClientGrant({
      clientId: GESTAO_Q01_CLIENTS.filialSul.id,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
    });
    const mixed = parseMcpPayload(
      await personaMcp(client, live.bearer, "tools/call", {
        name: "solicitar_acesso_agente",
        arguments: {
          accountRef: live.accountRef,
          agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
          agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id, randomUUID()],
        },
      }),
    );
    expect(isToolError(mixed)).toBe(true);
    const sent = parseMcpPayload(
      await personaMcp(client, live.bearer, "tools/call", {
        name: "solicitar_acesso_agente",
        arguments: {
          accountRef: live.accountRef,
          agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        },
      }),
    );
    expect(isToolError(sent)).toBe(false);
    expect(toolJson(sent).requested).toEqual([GESTAO_Q01_AGENTS.vendasOwned.id]);
  });

  it("iniciar_cadastro_fonte aceita {} ou o trio aprovado; fonte sem concessão não lista", async () => {
    const { runtime } = createGestaoI01Fixture();
    const client = request.agent(runtime.app);
    const granted = await runtime.persona.issueClientGrant({
      clientId: GESTAO_Q01_CLIENTS.filialSul.id,
      personaId: GESTAO_I01_PERSONA_ID,
      agentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
    });
    const empty = parseMcpPayload(
      await personaMcp(client, granted.bearer, "tools/call", {
        name: "iniciar_cadastro_fonte",
        arguments: {},
      }),
    );
    expect(isToolError(empty)).toBe(false);
    expect(toolJson(empty).url).toEqual(expect.stringContaining("/app/setup/"));
    expect(toolJson(empty).oneTime).toBe(true);

    const incomplete = parseMcpPayload(
      await personaMcp(client, granted.bearer, "tools/call", {
        name: "iniciar_cadastro_fonte",
        arguments: { requestId: randomUUID() },
      }),
    );
    expect(isToolError(incomplete)).toBe(true);

    const asked = parseMcpPayload(
      await personaMcp(client, granted.bearer, "tools/call", {
        name: "solicitar_acesso_agente",
        arguments: {
          accountRef: granted.accountRef,
          agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        },
      }),
    );
    expect(isToolError(asked)).toBe(false);
    const pendingTrio = parseMcpPayload(
      await personaMcp(client, granted.bearer, "tools/call", {
        name: "iniciar_cadastro_fonte",
        arguments: {
          requestId: randomUUID(),
          accountRef: granted.accountRef,
          agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        },
      }),
    );
    expect(isToolError(pendingTrio)).toBe(true);

    const owner = request.agent(runtime.app);
    const gestao = await loginGestao(owner, GESTAO_Q01_USERS.agentOwner.email);
    const inbox = await owner
      .get(GESTAO_PEDIDOS_PATHS.inbox)
      .set(origin)
      .set("x-csrf-token", gestao.csrf);
    const item = (
      inbox.body.items as { requestId: string; revision: number; publicRoundRef: string }[]
    )[0];
    if (item === undefined) {
      throw new Error("caixa do dono vazia");
    }
    const decided = await owner
      .post(GESTAO_PEDIDOS_PATHS.decisao(item.requestId))
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        attemptId: randomUUID(),
        expectedRevision: item.revision,
        decision: "approve",
        publicRoundRef: item.publicRoundRef,
      });
    expect(decided.status).toBe(200);
    const approved = parseMcpPayload(
      await personaMcp(client, granted.bearer, "tools/call", {
        name: "iniciar_cadastro_fonte",
        arguments: {
          requestId: item.requestId,
          accountRef: granted.accountRef,
          agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        },
      }),
    );
    expect(isToolError(approved)).toBe(false);

    runtime.persona.bindCreatedSource(
      {
        ...trainingSource,
        id: randomUUID(),
        personaId: GESTAO_I01_PERSONA_ID,
        name: "Vendas Sul",
        agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
      },
      false,
    );
    const listed = parseMcpPayload(
      await personaMcp(client, granted.bearer, "tools/call", {
        name: "listar_fontes",
        arguments: {},
      }),
    );
    expect(isToolError(listed)).toBe(false);
    expect(toolJson(listed)).toEqual([]);
  });
});
