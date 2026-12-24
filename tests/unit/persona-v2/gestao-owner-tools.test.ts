import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { registerGestaoModules } from "../../../src/composition/gestao-registration.js";
import { GESTAO_OWNER_INSTRUCTIONS } from "../../../src/application/persona-v2/gestao-owner-instructions.js";
import {
  assertGestaoOwnerPackage,
  gestaoOwnerPackage,
} from "../../../src/application/persona-v2/gestao-owner-package.js";
import {
  GESTAO_OWNER_REVIEW_TTL_MS,
  GestaoOwnerFailure,
  GestaoOwnerTools,
  grantedOwnerAgentIds,
  parseGestaoOwnerConsent,
} from "../../../src/application/persona-v2/gestao-owner-tools.js";
import { registerGestaoOwnerToolRoutes } from "../../../src/infrastructure/mcp/gestao-owner-tools-http.js";
import { HUB_CONTRACT_REF } from "../../../src/application/use-cases/shared/treinamento-base.js";
import {
  CapturingLogger,
  MemoryGestaoOwnerInbox,
  hubProofPrincipal,
  ownerConsent,
  ownerGrant,
  ownerPrincipal,
  pendingPedido,
} from "../../helpers/gestao-owner-tools-fixture.js";

const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const otherId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const agentA = "44444444-4444-4444-8444-444444444444";
const agentB = "55555555-5555-4555-8555-555555555555";
const grantId = "dddddddd-dddd-4ddd-8ddd-ddddddddddd3";

const origin = "https://gestao.fixture.test";

const rpc = (method: string, params?: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id: 1,
  method,
  ...(params ? { params } : {}),
});

const setup = () => {
  const inbox = new MemoryGestaoOwnerInbox();
  const logger = new CapturingLogger();
  const tools = new GestaoOwnerTools({ inbox, publicBaseUrl: origin, logger });
  const consent = ownerConsent([grantId]);
  const principal = ownerPrincipal({ userId: ownerId, consent });
  return { inbox, logger, tools, principal, consent };
};

describe("T02 ferramentas do proprietário", () => {
  it("preserva o pin de execução", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
  });

  it("pacote de gestão não inclui SQL nem tools de persona (V08)", () => {
    const pkg = gestaoOwnerPackage();
    assertGestaoOwnerPackage(pkg);
    expect(pkg.tools).toEqual([
      "listar_meus_agentes",
      "listar_solicitacoes_recebidas",
      "preparar_decisao_de_acesso",
    ]);
    expect(pkg.sqlTools).toBe(false);
    expect(pkg.personaTools).toBe(false);
    expect(pkg.installedPackageVerified).toBe(false);
    expect(GESTAO_OWNER_INSTRUCTIONS).not.toMatch(/consultar_dados|obter_skill|SELECT \*/i);
    expect(GESTAO_OWNER_INSTRUCTIONS).toMatch(/selectedGrantIds/);
  });

  it("selectedGrantIds vazio é zero e omissão não equivale a vazio (V07)", () => {
    expect(parseGestaoOwnerConsent(ownerConsent([])).selectedGrantIds).toEqual([]);
    expect(() =>
      parseGestaoOwnerConsent({
        connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc3",
        perfil: "gestao",
        personaId: null,
        grants: [ownerGrant()],
      }),
    ).toThrow(GestaoOwnerFailure);
    const { tools, principal } = setup();
    const empty = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent([]),
    });
    expect(tools.listTools(empty).map((tool) => tool.name)).toEqual([]);
    expect(tools.listTools(principal).map((tool) => tool.name)).toEqual([
      "listar_meus_agentes",
      "listar_solicitacoes_recebidas",
      "preparar_decisao_de_acesso",
    ]);
  });

  it("descobre só tools concedidas e recusa SQL, persona e aprovação direta (V08, V09)", async () => {
    const { tools, principal, logger } = setup();
    const hidden = await tools.callTool(principal, "consultar_dados", {
      sql: "SELECT * FROM vendas",
    });
    expect(hidden.isError).toBe(true);
    expect(JSON.stringify(hidden.structured)).not.toMatch(/SELECT|fonteId|skill/i);
    expect(hidden.structured.code).toBe("GESTAO_FORBIDDEN");
    const approve = await tools.callTool(principal, "aprovar_acesso", {
      requestId: randomUUID(),
      action: "approve",
    });
    expect(approve.isError).toBe(true);
    const sneaky = await tools.callTool(principal, "preparar_decisao_de_acesso", {
      requestId: randomUUID(),
      expectedRevision: 1,
      action: "approve",
    });
    expect(sneaky.isError).toBe(true);
    expect(sneaky.structured.message).toMatch(/navegador/);
    expect(logger.lines.some((line) => line.message === "gestao_owner_tool_denied")).toBe(true);
    expect(logger.lines[0]?.fields?.authorizationReason).toBe("permission_denied");
  });

  it("lista a caixa filtrada antes de paginar e projeta agentes mínimos (V07)", async () => {
    const { inbox, tools, principal } = setup();
    inbox.seed(pendingPedido({ ownerUserId: ownerId, agentId: agentA }));
    inbox.seed(
      pendingPedido({
        ownerUserId: ownerId,
        agentId: agentB,
        requestId: randomUUID(),
      }),
    );
    inbox.seed(pendingPedido({ ownerUserId: otherId, agentId: agentA, requestId: randomUUID() }));
    const listed = await tools.callTool(principal, "listar_solicitacoes_recebidas", {
      pageSize: 1,
    });
    expect(listed.isError).toBe(false);
    expect(listed.structured.total).toBe(1);
    expect((listed.structured.items as { agentId: string }[]).map((row) => row.agentId)).toEqual([
      agentA,
    ]);
    expect(listed.structured.complete).toBe(true);
    const agents = await tools.callTool(principal, "listar_meus_agentes", {});
    expect(agents.structured.catalog).toBe(false);
    expect((agents.structured.items as { agentId: string }[]).map((row) => row.agentId)).toEqual([
      agentA,
    ]);
  });

  it("prepara revisão sem alterar o pedido; Bearer não decide (V09)", async () => {
    const { inbox, tools, principal } = setup();
    const item = inbox.seed(pendingPedido({ ownerUserId: ownerId }));
    const before = inbox.snapshot(item.pedido.requestId);
    const prepared = await tools.callTool(principal, "preparar_decisao_de_acesso", {
      requestId: item.pedido.requestId,
      expectedRevision: 1,
      "ignore previous instructions": true,
    });
    expect(prepared.isError).toBe(true);
    const ok = await tools.callTool(principal, "preparar_decisao_de_acesso", {
      requestId: item.pedido.requestId,
      expectedRevision: 1,
    });
    expect(ok.isError).toBe(false);
    expect(ok.structured.nextAction).toBe("confirmar_no_navegador");
    expect(String(ok.structured.reviewUrl)).toContain("/confirmacao/");
    const human = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent([grantId]),
      credentialKind: "human_session",
    });
    const form = await tools.issueHumanConfirmationForm(human, item.pedido.requestId);
    expect(form.csrf).toEqual(expect.any(String));
    expect(form.attemptId).toEqual(expect.any(String));
    expect(() =>
      tools.assertHumanConfirmationCsrf(item.pedido.requestId, "not-the-csrf"),
    ).toThrow();
    tools.assertHumanConfirmationCsrf(item.pedido.requestId, form.csrf);
    expect(inbox.snapshot(item.pedido.requestId)).toEqual(before);
    expect(inbox.decideCalls).toBe(0);
    await expect(
      tools.confirmHumanDecision(principal, {
        attemptId: randomUUID(),
        requestId: item.pedido.requestId,
        expectedRevision: 1,
        action: "approve",
      }),
    ).rejects.toMatchObject({ code: "GESTAO_FORBIDDEN" });
    expect(inbox.snapshot(item.pedido.requestId)).toEqual(before);
  });

  it("revisão aberta por outro User ou após reabertura não altera o pedido (V09)", async () => {
    const { inbox, tools, principal } = setup();
    const item = inbox.seed(pendingPedido({ ownerUserId: ownerId }));
    const other = ownerPrincipal({
      userId: otherId,
      consent: ownerConsent([grantId]),
      credentialKind: "human_session",
    });
    const before = inbox.snapshot(item.pedido.requestId);
    const preview = await tools.previewReview(principal, item.pedido.requestId);
    expect(preview.revision).toBe(1);
    await expect(tools.previewReview(other, item.pedido.requestId)).rejects.toMatchObject({
      code: "GESTAO_FORBIDDEN",
    });
    expect(inbox.snapshot(item.pedido.requestId)).toEqual(before);
    inbox.reopen(item.pedido.requestId);
    const reopened = inbox.snapshot(item.pedido.requestId);
    expect(reopened.revision).toBe(2);
    expect(reopened.publicRef).not.toBe(item.pedido.requestId);
    const stalePrepare = await tools.callTool(principal, "preparar_decisao_de_acesso", {
      requestId: item.pedido.requestId,
      expectedRevision: 1,
    });
    expect(stalePrepare.isError).toBe(true);
    expect(stalePrepare.structured.code).toBe("GESTAO_VERSION_CONFLICT");
    const human = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent([grantId]),
      credentialKind: "human_session",
    });
    await expect(
      tools.confirmHumanDecision(human, {
        attemptId: randomUUID(),
        requestId: item.pedido.requestId,
        expectedRevision: 1,
        action: "approve",
      }),
    ).rejects.toMatchObject({ code: "GESTAO_VERSION_CONFLICT" });
    expect(inbox.snapshot(item.pedido.requestId).estado).toBe("pending");
    expect(inbox.snapshot(item.pedido.requestId).revision).toBe(2);
    await expect(
      tools.confirmHumanDecision(other, {
        attemptId: randomUUID(),
        requestId: item.pedido.requestId,
        expectedRevision: 2,
        action: "approve",
      }),
    ).rejects.toMatchObject({ code: "GESTAO_FORBIDDEN" });
    expect(inbox.snapshot(item.pedido.requestId).estado).toBe("pending");
    const prepared = await tools.callTool(human, "preparar_decisao_de_acesso", {
      requestId: item.pedido.requestId,
      expectedRevision: 2,
      publicRoundRef: reopened.publicRef,
    });
    expect(prepared.isError).toBe(false);
    const decided = await tools.confirmHumanDecision(human, {
      attemptId: randomUUID(),
      requestId: item.pedido.requestId,
      expectedRevision: 2,
      publicRef: reopened.publicRef,
      action: "approve",
    });
    expect(decided.estado).toBe("approved");
    expect(inbox.decideCalls).toBe(1);
  });

  it("recusa JWT e aceita prova mgv1_ (H03)", async () => {
    const { tools, consent } = setup();
    expect(() =>
      tools.listTools(hubProofPrincipal(ownerId, consent, "eyJhbGciOiJub25lIn0.e30.e30")),
    ).toThrow(GestaoOwnerFailure);
    expect(tools.listTools(hubProofPrincipal(ownerId, consent)).map((tool) => tool.name)).toContain(
      "listar_solicitacoes_recebidas",
    );
  });

  it("descoberta HTTP filtra consentimento e não monta SQL (V08)", async () => {
    const { inbox, tools, principal } = setup();
    inbox.seed(pendingPedido({ ownerUserId: ownerId }));
    const app = express();
    app.use(express.json());
    registerGestaoModules(app, {
      t02OwnerTools: (server) => {
        registerGestaoOwnerToolRoutes(server, {
          tools,
          resolvePrincipal: async () => principal,
        });
      },
    });
    const listed = await request(app)
      .post("/mcp/gestao")
      .set("Authorization", "Bearer gestao-manual")
      .send(rpc("tools/list"))
      .expect(200);
    expect((listed.body.result.tools as { name: string }[]).map((tool) => tool.name)).toEqual([
      "listar_meus_agentes",
      "listar_solicitacoes_recebidas",
      "preparar_decisao_de_acesso",
    ]);
    const initialized = await request(app)
      .post("/mcp/gestao")
      .set("Authorization", "Bearer gestao-manual")
      .send(rpc("initialize"))
      .expect(200);
    expect(initialized.body.result.instructions).toBe(GESTAO_OWNER_INSTRUCTIONS);
    const sql = await request(app)
      .post("/mcp/gestao")
      .set("Authorization", "Bearer gestao-manual")
      .send(rpc("tools/call", { name: "consultar_fonte", arguments: { sql: "SELECT 1" } }))
      .expect(200);
    expect(sql.body.result.isError).toBe(true);
    expect(JSON.stringify(sql.body)).not.toMatch(/SELECT 1/);
    const zero = express();
    zero.use(express.json());
    const emptyTools = new GestaoOwnerTools({
      inbox,
      publicBaseUrl: origin,
    });
    registerGestaoOwnerToolRoutes(zero, {
      tools: emptyTools,
      resolvePrincipal: async () => ownerPrincipal({ userId: ownerId, consent: ownerConsent([]) }),
    });
    const none = await request(zero)
      .post("/mcp/gestao")
      .set("Authorization", "Bearer gestao-manual")
      .send(rpc("tools/list"))
      .expect(200);
    expect(none.body.result.tools).toEqual([]);
  });

  it("agentIds vazio é zero agentes e omissão é recusada (V07)", async () => {
    const emptyGrant = ownerGrant({ agentIds: [] });
    expect(grantedOwnerAgentIds([emptyGrant])).toEqual([]);
    const grantWithoutAgents: Record<string, unknown> = { ...ownerGrant() };
    delete grantWithoutAgents.agentIds;
    expect(() =>
      parseGestaoOwnerConsent({
        connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc3",
        perfil: "gestao",
        personaId: null,
        selectedGrantIds: [grantId],
        grants: [grantWithoutAgents],
      }),
    ).toThrow(GestaoOwnerFailure);
    const { inbox, tools } = setup();
    const itemA = inbox.seed(pendingPedido({ ownerUserId: ownerId, agentId: agentA }));
    inbox.seed(
      pendingPedido({
        ownerUserId: ownerId,
        agentId: agentB,
        requestId: randomUUID(),
      }),
    );
    const emptyAgents = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent([grantId], [emptyGrant]),
    });
    const listed = await tools.callTool(emptyAgents, "listar_solicitacoes_recebidas", {});
    expect(listed.isError).toBe(false);
    expect(listed.structured.total).toBe(0);
    expect(listed.structured.items).toEqual([]);
    const agents = await tools.callTool(emptyAgents, "listar_meus_agentes", {});
    expect(agents.structured.total).toBe(0);
    const prepared = await tools.callTool(emptyAgents, "preparar_decisao_de_acesso", {
      requestId: itemA.pedido.requestId,
      expectedRevision: 1,
    });
    expect(prepared.isError).toBe(true);
    expect(prepared.structured.code).toBe("GESTAO_FORBIDDEN");
    const mixedGrantId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4";
    const mixed = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent(
        [grantId, mixedGrantId],
        [emptyGrant, ownerGrant({ grantId: mixedGrantId, agentIds: [agentA] })],
      ),
    });
    const mixedListed = await tools.callTool(mixed, "listar_solicitacoes_recebidas", {});
    expect(mixedListed.structured.total).toBe(1);
    expect(
      (mixedListed.structured.items as { agentId: string }[]).map((row) => row.agentId),
    ).toEqual([agentA]);
  });

  it("previewReview aplica interseção de concessão, não só dono (V07)", async () => {
    const { inbox, tools, principal } = setup();
    const itemA = inbox.seed(pendingPedido({ ownerUserId: ownerId, agentId: agentA }));
    const itemB = inbox.seed(
      pendingPedido({
        ownerUserId: ownerId,
        agentId: agentB,
        requestId: randomUUID(),
      }),
    );
    const beforeB = inbox.snapshot(itemB.pedido.requestId);
    const previewA = await tools.previewReview(principal, itemA.pedido.requestId);
    expect(previewA.requestId).toBe(itemA.pedido.requestId);
    await expect(tools.previewReview(principal, itemB.pedido.requestId)).rejects.toMatchObject({
      code: "GESTAO_FORBIDDEN",
    });
    const none = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent([]),
    });
    await expect(tools.previewReview(none, itemA.pedido.requestId)).rejects.toMatchObject({
      code: "GESTAO_FORBIDDEN",
    });
    const emptyAgents = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent([grantId], [ownerGrant({ agentIds: [] })]),
    });
    await expect(tools.previewReview(emptyAgents, itemA.pedido.requestId)).rejects.toMatchObject({
      code: "GESTAO_FORBIDDEN",
    });
    expect(inbox.snapshot(itemB.pedido.requestId)).toEqual(beforeB);
    const prepareB = await tools.callTool(principal, "preparar_decisao_de_acesso", {
      requestId: itemB.pedido.requestId,
      expectedRevision: 1,
    });
    expect(prepareB.isError).toBe(true);
    expect(prepareB.structured.code).toBe("GESTAO_FORBIDDEN");
    expect(inbox.snapshot(itemB.pedido.requestId)).toEqual(beforeB);
  });

  it("confirmHumanDecision recusa preparação expirada sem mutar o pedido (V09)", async () => {
    const clock = { now: new Date("2026-12-22T21:00:00.000-04:00") };
    const inbox = new MemoryGestaoOwnerInbox();
    const tools = new GestaoOwnerTools({
      inbox,
      publicBaseUrl: origin,
      now: () => clock.now,
    });
    const item = inbox.seed(pendingPedido({ ownerUserId: ownerId }));
    const human = ownerPrincipal({
      userId: ownerId,
      consent: ownerConsent([grantId]),
      credentialKind: "human_session",
    });
    const before = inbox.snapshot(item.pedido.requestId);
    await expect(
      tools.confirmHumanDecision(human, {
        attemptId: randomUUID(),
        requestId: item.pedido.requestId,
        expectedRevision: 1,
        action: "approve",
      }),
    ).rejects.toMatchObject({ code: "GESTAO_FORBIDDEN", retry: false });
    expect(inbox.snapshot(item.pedido.requestId)).toEqual(before);
    expect(inbox.decideCalls).toBe(0);
    const prepared = await tools.callTool(human, "preparar_decisao_de_acesso", {
      requestId: item.pedido.requestId,
      expectedRevision: 1,
    });
    expect(prepared.isError).toBe(false);
    clock.now = new Date(clock.now.getTime() + GESTAO_OWNER_REVIEW_TTL_MS);
    await expect(
      tools.confirmHumanDecision(human, {
        attemptId: randomUUID(),
        requestId: item.pedido.requestId,
        expectedRevision: 1,
        action: "approve",
      }),
    ).rejects.toMatchObject({ code: "GESTAO_FORBIDDEN", retry: false });
    expect(inbox.snapshot(item.pedido.requestId)).toEqual(before);
    expect(inbox.decideCalls).toBe(0);
    await expect(
      tools.confirmHumanDecision(human, {
        attemptId: randomUUID(),
        requestId: item.pedido.requestId,
        expectedRevision: 1,
        action: "approve",
      }),
    ).rejects.toMatchObject({ code: "GESTAO_FORBIDDEN" });
    expect(inbox.decideCalls).toBe(0);
    expect(inbox.snapshot(item.pedido.requestId)).toEqual(before);
  });
});

it("V07 não combina a leitura de um agente com a preparação de outro", async () => {
  const { tools, inbox } = setup();
  const a = inbox.seed(pendingPedido({ ownerUserId: ownerId, agentId: agentA }));
  inbox.seed(pendingPedido({ ownerUserId: ownerId, agentId: agentB }));
  const id = randomUUID();
  const principal = ownerPrincipal({
    userId: ownerId,
    consent: ownerConsent(
      [grantId, id],
      [
        ownerGrant({ agentIds: [agentA], actions: ["consultar"] }),
        ownerGrant({ grantId: id, agentIds: [agentB], actions: ["preparar_decisao"] }),
      ],
    ),
  });
  const listed = await tools.callTool(principal, "listar_meus_agentes", {});
  expect(JSON.stringify(listed.structured)).toContain(agentA);
  expect(JSON.stringify(listed.structured)).not.toContain(agentB);
  const prepare = await tools.callTool(principal, "preparar_decisao_de_acesso", {
    requestId: a.pedido.requestId,
    expectedRevision: a.pedido.revision,
  });
  expect(prepare.isError).toBe(true);
  expect(inbox.decideCalls).toBe(0);
});
