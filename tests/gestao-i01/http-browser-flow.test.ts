import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { GESTAO_PEDIDOS_PATHS } from "../../src/application/persona-v2/gestao-pedidos-rotas.js";
import { GESTAO_FONTE_PATHS } from "../../src/application/persona-v2/gestao-fonte-rotas.js";
import { gestaoRegistrationManifest } from "../../src/composition/gestao-registration.js";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
} from "../helpers/gestao-q01/identities.js";
import { GESTAO_Q01_PORTS } from "../helpers/gestao-q01/resources.js";
import {
  createGestaoI01Fixture,
  GESTAO_I01_HOST_HEADERS,
  GESTAO_I01_PERSONA_ID,
  GESTAO_I01_REST_REQUEST_ID,
  restCycleIgnoringAttemptId,
} from "../helpers/gestao-i01/app.js";

const origin = GESTAO_I01_HOST_HEADERS;
const password = GESTAO_Q01_USERS.agentOwner.password;

interface GestaoI01InboxItem {
  readonly agentId: string;
  readonly status: string;
  readonly requestId: string;
  readonly revision: number;
  readonly publicRoundRef: string;
}

const inboxItems = (body: unknown): GestaoI01InboxItem[] => {
  if (typeof body !== "object" || body === null || !("items" in body)) {
    return [];
  }
  const items = body.items;
  return Array.isArray(items) ? (items as GestaoI01InboxItem[]) : [];
};

async function loginClient(
  app: ReturnType<typeof request>,
  email: string,
): Promise<{ csrf: string; agent: ReturnType<typeof request> }> {
  const agent = app;
  const response = await agent.post("/api/admin/login").set(origin).send({ email, password });
  expect(response.status).toBe(200);
  return { csrf: response.body.csrfToken as string, agent };
}

async function loginGestao(
  app: ReturnType<typeof request>,
  email: string,
): Promise<{ csrf: string; agent: ReturnType<typeof request> }> {
  const response = await app.post("/api/gestao/login").set(origin).send({ email, password });
  expect(response.status).toBe(200);
  return { csrf: response.body.csrfToken as string, agent: app };
}

describe("I01 HTTP isolado (auth, pedido, decisão, prévia, gravação)", () => {
  it("não monta /management/* nem altera o pin de execução", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(gestaoRegistrationManifest().mountedByP00).toBe(false);
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoI01App");
    expect(production).toContain("PRODUCTION_GESTAO_HOOKS");
    expect(production).not.toMatch(/m03AccessConsole\s*:/);
    expect(production).not.toMatch(/m06CredentialSurface\s*:/);
    expect(production).not.toMatch(/t01PersonaTools\s*:/);
    expect(production).not.toMatch(/t02OwnerTools\s*:/);
    expect(production).not.toContain("/management/");
  });

  it("usa só a porta Q01 5288, nunca 5188", async () => {
    expect(GESTAO_Q01_PORTS.mcp).toBe(5288);
    expect(GESTAO_Q01_PORTS.mcp).not.toBe(5188);
    const { runtime } = createGestaoI01Fixture();
    const server = createServer(runtime.app);
    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(GESTAO_Q01_PORTS.mcp, "127.0.0.1", () => resolveListen());
    });
    try {
      const address = server.address();
      expect(address).toMatchObject({ port: 5288 });
      const health = await fetch("http://127.0.0.1:5288/api/i01/health");
      expect(health.status).toBe(403);
      const ok = await fetch("http://127.0.0.1:5288/api/i01/health", {
        headers: { Origin: "http://127.0.0.1:5288" },
      });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as {
        isolated: boolean;
        managementRoutesMounted: boolean;
        sharedHubReplicaCache: boolean;
      };
      expect(body.isolated).toBe(true);
      expect(body.managementRoutesMounted).toBe(false);
      expect(body.sharedHubReplicaCache).toBe(false);
    } finally {
      await new Promise<void>((resolveClose, reject) =>
        server.close((error) => (error ? reject(error) : resolveClose())),
      );
    }
  });

  it("autentica por perfil, token por conta, pede, decide, grava e distingue desfechos", async () => {
    const { runtime } = createGestaoI01Fixture();
    const client = request.agent(runtime.app);
    const owner = request.agent(runtime.app);
    const matriz = await loginClient(client, GESTAO_Q01_CLIENTS.matriz.email);
    const additional = await client
      .post("/api/admin/contas/autenticar")
      .set(origin)
      .set("x-csrf-token", matriz.csrf)
      .send({ email: GESTAO_Q01_CLIENTS.filialSul.email, password });
    expect(additional.status).toBe(200);
    expect(additional.body.ownerClientId).toBe(GESTAO_Q01_CLIENTS.matriz.id);
    const sul = (additional.body.contas as { accountRef: string; clientId: string }[]).find(
      (item) => item.clientId === GESTAO_Q01_CLIENTS.filialSul.id,
    );
    expect(sul?.accountRef).toBeTruthy();
    expect(sul?.accountRef).not.toBe(GESTAO_Q01_CLIENTS.matriz.id);
    const attemptId = randomUUID();
    const asked = await client
      .post(GESTAO_PEDIDOS_PATHS.pedidos(sul!.accountRef))
      .set(origin)
      .set("x-csrf-token", matriz.csrf)
      .send({
        attemptId,
        agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(asked.status).toBe(200);
    expect(asked.body.status).toBe("confirmed");
    const gestao = await loginGestao(owner, GESTAO_Q01_USERS.agentOwner.email);
    const inbox = await owner
      .get(GESTAO_PEDIDOS_PATHS.inbox)
      .set(origin)
      .set("x-csrf-token", gestao.csrf);
    expect(inbox.status).toBe(200);
    const pending = inboxItems(inbox.body).find(
      (item) => item.agentId === GESTAO_Q01_AGENTS.vendasOwned.id,
    );
    expect(pending?.status).toBe("pending");
    expect(pending?.requestId).toEqual(expect.any(String));
    if (pending === undefined) {
      throw new Error("caixa do dono sem o pedido da Filial Sul");
    }
    const decisionAttempt = randomUUID();
    const decided = await owner
      .post(GESTAO_PEDIDOS_PATHS.decisao(pending.requestId))
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        attemptId: decisionAttempt,
        expectedRevision: pending.revision,
        decision: "approve",
        publicRoundRef: pending.publicRoundRef,
      });
    expect(decided.status).toBe(200);
    expect(decided.body.status).toBe("confirmed");
    const replay = await owner
      .post(GESTAO_PEDIDOS_PATHS.decisao(pending.requestId))
      .set(origin)
      .set("x-csrf-token", gestao.csrf)
      .send({
        attemptId: decisionAttempt,
        expectedRevision: pending.revision,
        decision: "approve",
        publicRoundRef: pending.publicRoundRef,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe("lost_response");
    expect(replay.body.nextAction).toBe("check_attempt");
    const conferir = await owner
      .get(GESTAO_PEDIDOS_PATHS.tentativaGestao(decisionAttempt))
      .set(origin)
      .set("x-csrf-token", gestao.csrf);
    expect(conferir.body.status).toBe("lost_response");
    const fonteAttempt = randomUUID();
    const preview = await client
      .post(GESTAO_FONTE_PATHS.verificar(GESTAO_I01_PERSONA_ID))
      .set(origin)
      .set("x-csrf-token", matriz.csrf)
      .send({
        attemptId: fonteAttempt,
        accountRef: sul!.accountRef,
        expectedClientId: GESTAO_Q01_CLIENTS.filialSul.id,
        agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        name: "Vendas Sul",
        purpose: "Consulta",
        environment: "test",
        dialect: "mssql",
        email: GESTAO_Q01_CLIENTS.filialSul.email,
        password,
        clientToken: GESTAO_Q01_AGENTS.vendasOwned.technicalTokens[0],
        sessionKind: "responsible",
        accountLabel: "Filial Sul",
        agentName: "Vendas",
      });
    expect(preview.status).toBe(200);
    expect(preview.body.status).toBe("preview");
    const saved = await client
      .post(GESTAO_FONTE_PATHS.confirmar(GESTAO_I01_PERSONA_ID))
      .set(origin)
      .set("x-csrf-token", matriz.csrf)
      .send({
        attemptId: fonteAttempt,
        previewRef: preview.body.preview.previewRef,
        expectedRevision: preview.body.preview.revision,
        confirmed: true,
      });
    expect(saved.status).toBe(200);
    expect(saved.body.status).toBe("saved");
    expect(saved.body.sourceId ?? saved.body.fonte?.id).toEqual(expect.any(String));
    const recovered = await client
      .get(GESTAO_FONTE_PATHS.tentativa(GESTAO_I01_PERSONA_ID, fonteAttempt))
      .set(origin)
      .set("x-csrf-token", matriz.csrf);
    expect(recovered.body.status).toBe("saved");
  });

  it("explica Client pendente e recusa CSRF cruzado", async () => {
    const { runtime } = createGestaoI01Fixture();
    const agent = request.agent(runtime.app);
    const pending = await loginClient(agent, GESTAO_Q01_CLIENTS.pending.email);
    const asked = await agent
      .post(GESTAO_PEDIDOS_PATHS.pedidos(GESTAO_Q01_CLIENTS.pending.id))
      .set(origin)
      .set("x-csrf-token", pending.csrf)
      .send({
        attemptId: randomUUID(),
        agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(asked.status).toBe(403);
    expect(asked.body.error.code).toBe("GESTAO_FORBIDDEN");
    expect(String(asked.body.error.message ?? asked.text)).toMatch(/cadastro|bloqueio/i);
    const csrf = await agent
      .post(GESTAO_PEDIDOS_PATHS.pedidos(GESTAO_Q01_CLIENTS.pending.id))
      .set(origin)
      .set("x-csrf-token", "csrf-errado")
      .send({
        attemptId: randomUUID(),
        agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(csrf.status).toBe(403);
  });

  it("distingue forbidden, unknown e lost_response; REST legado não prova V05", async () => {
    const rest = restCycleIgnoringAttemptId("owner-token");
    const { runtime: restRuntime } = createGestaoI01Fixture({ cycle: rest });
    const restOwner = request.agent(restRuntime.app);
    const restLogin = await loginGestao(restOwner, GESTAO_Q01_USERS.agentOwner.email);
    const missing = await restOwner
      .get(GESTAO_PEDIDOS_PATHS.tentativaGestao(randomUUID()))
      .set(origin)
      .set("x-csrf-token", restLogin.csrf);
    expect(missing.status).toBe(503);
    expect(missing.body.error.code).toBe("GESTAO_OUTCOME_UNKNOWN");
    const unavailable = await restOwner
      .post(GESTAO_PEDIDOS_PATHS.decisao(randomUUID()))
      .set(origin)
      .set("x-csrf-token", restLogin.csrf)
      .send({ attemptId: randomUUID(), expectedRevision: 1, decision: "approve" });
    expect(unavailable.status).toBe(403);
    expect(unavailable.body.error.code).toBe("GESTAO_FORBIDDEN");
    const restAttempt = randomUUID();
    const first = await restOwner
      .post(GESTAO_PEDIDOS_PATHS.decisao(GESTAO_I01_REST_REQUEST_ID))
      .set(origin)
      .set("x-csrf-token", restLogin.csrf)
      .send({
        attemptId: restAttempt,
        expectedRevision: 1,
        decision: "approve",
      });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe("confirmed");
    const restReplay = await restOwner
      .post(GESTAO_PEDIDOS_PATHS.decisao(GESTAO_I01_REST_REQUEST_ID))
      .set(origin)
      .set("x-csrf-token", restLogin.csrf)
      .send({
        attemptId: restAttempt,
        expectedRevision: 1,
        decision: "approve",
      });
    expect(restReplay.body.status).toBe("lost_response");
    expect(restReplay.body.status).not.toBe("unknown");
    expect(restReplay.body.status).not.toBe("forbidden");

    const { runtime } = createGestaoI01Fixture();
    const client = request.agent(runtime.app);
    const ownerAgent = request.agent(runtime.app);
    const foreign = request.agent(runtime.app);
    const sul = await loginClient(client, GESTAO_Q01_CLIENTS.filialSul.email);
    await client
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
    const ownerLogin = await loginGestao(ownerAgent, GESTAO_Q01_USERS.agentOwner.email);
    const inbox = await ownerAgent
      .get(GESTAO_PEDIDOS_PATHS.inbox)
      .set(origin)
      .set("x-csrf-token", ownerLogin.csrf);
    const item = inboxItems(inbox.body)[0];
    expect(item?.requestId).toEqual(expect.any(String));
    if (item === undefined) {
      throw new Error("caixa do dono vazia");
    }
    const other = await loginGestao(foreign, GESTAO_Q01_USERS.foreignOwner.email);
    const stolen = await foreign
      .post(GESTAO_PEDIDOS_PATHS.decisao(item.requestId))
      .set(origin)
      .set("x-csrf-token", other.csrf)
      .send({
        attemptId: randomUUID(),
        expectedRevision: item.revision,
        decision: "approve",
        publicRoundRef: item.publicRoundRef,
      });
    expect(stolen.status).toBe(403);
    expect(stolen.body.error.code).toBe("GESTAO_FORBIDDEN");
    expect(stolen.body.error.code).not.toBe("GESTAO_OUTCOME_UNKNOWN");
  });

  it("recusa corpo acima de 64 KiB antes do efeito", async () => {
    const { runtime } = createGestaoI01Fixture();
    const oversized = "x".repeat(65 * 1024);
    const response = await request(runtime.app)
      .post("/api/admin/login")
      .set(origin)
      .set("content-type", "application/json")
      .send(`{"email":"a@b.c","password":"${oversized}"}`);
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe("REQUEST_TOO_LARGE");
  });
});
