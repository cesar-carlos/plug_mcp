import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createGestaoF02App,
  gestaoF02MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f02.js";
import { GESTAO_MCP_ROTAS_F02 } from "../../src/application/persona-v2/gestao/rotas.js";
import { GESTAO_F02_PIN_GAPS } from "../../src/domain/persona-v2/gestao/manutencao.js";
import { GESTAO_F02_ORIGIN, GESTAO_F02_PORTS } from "../helpers/gestao-f02/resources.js";
import { GestaoF02PinHub } from "../helpers/gestao-f02/pin-hub.js";

const auth = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

describe("F02 acesso e manutenção HTTP isolado (V03/V06/V10/V22)", () => {
  let hub: GestaoF02PinHub;
  let app: ReturnType<typeof createGestaoF02App>["app"];

  beforeEach(() => {
    hub = new GestaoF02PinHub();
    ({ app } = createGestaoF02App({
      publicBaseUrl: GESTAO_F02_ORIGIN,
      sessions: hub,
      cycle: hub,
      hubCredential: hub,
      m04: hub,
      fontes: hub,
    }));
  });

  it("distinguishes leave, revoke, hub credential and source maintenance", async () => {
    const client = hub.seedClient();
    const owner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(client.clientId, agentId);
    const personaId = randomUUID();
    const sourceId = randomUUID();
    hub.seedFonte({
      sourceId,
      personaId,
      clientId: client.clientId,
      agentId,
      name: "Vendas",
      dialect: "postgres",
      identityHash: "identity-vendas-1",
      trained: true,
      hasPublications: false,
      hasRegistrationReceipt: true,
      authorizationVersion: 1,
      technicalToken: "fonte-token-original",
    });

    const impact = await request(app)
      .post("/api/admin/acessos/impacto")
      .set(auth(client.accessToken))
      .send({ agentIds: [agentId] });
    expect(impact.status).toBe(200);
    expect(impact.body.impact).toEqual([
      expect.objectContaining({ sourceId, name: "Vendas", trained: true, blockedByLeave: true }),
    ]);

    const hubToken = await request(app)
      .put("/api/admin/acessos/credencial-hub")
      .set(auth(client.accessToken))
      .send({ agentId, clientToken: "hub-link-token" });
    expect(hubToken.status).toBe(200);
    expect(hubToken.body.kind).toBe("credencial_hub");
    expect(hubToken.body.fillsSource).toBe(false);
    expect((await hub.get(personaId, sourceId))?.technicalTokenFingerprint).not.toBe(
      hubToken.body.value,
    );

    const revoke = await request(app)
      .post(`/api/gestao/agentes/${agentId}/clientes/${client.clientId}/revogar`)
      .set(auth(owner.accessToken));
    expect(revoke.status).toBe(200);
    expect(revoke.body.kind).toBe("revogacao");
    expect(revoke.body.trainingPreserved).toBe(true);
    expect((await hub.get(personaId, sourceId))?.trained).toBe(true);
  });

  it("does not treat F01 approved registration as agent access", async () => {
    const registered = hub.seedClient({ registeredOnly: true });
    const owner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    const token = await request(app)
      .post("/api/admin/acessos/credencial-hub/consultar")
      .set(auth(registered.accessToken))
      .send({ agentId });
    expect(token.status).toBe(403);
    expect(token.body.error.code).toBe("GESTAO_FORBIDDEN");

    const leave = await request(app)
      .post("/api/admin/acessos/sair")
      .set(auth(registered.accessToken))
      .send({ agentId, attemptId: randomUUID() });
    expect(leave.status).toBe(200);
    expect(leave.body.items[0].outcome).toBe("absent");
    expect(leave.body.hubMessageIsProof).toBe(false);
  });

  it("leaves only the chosen binding and preserves training on remaining agents", async () => {
    const client = hub.seedClient();
    const owner = hub.seedOwner();
    const keep = hub.seedAgent(owner.ownerUserId);
    const leave = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(client.clientId, keep);
    hub.grantAccess(client.clientId, leave);
    const personaId = randomUUID();
    hub.seedFonte({
      sourceId: randomUUID(),
      personaId,
      clientId: client.clientId,
      agentId: keep,
      name: "Filial keep",
      dialect: "postgres",
      identityHash: "keep-id",
      trained: true,
      hasPublications: true,
      hasRegistrationReceipt: true,
      authorizationVersion: 1,
      technicalToken: "keep-token",
    });
    hub.seedFonte({
      sourceId: randomUUID(),
      personaId,
      clientId: client.clientId,
      agentId: leave,
      name: "Filial leave",
      dialect: "postgres",
      identityHash: "leave-id",
      trained: true,
      hasPublications: false,
      hasRegistrationReceipt: true,
      authorizationVersion: 1,
      technicalToken: "leave-token",
    });

    const result = await request(app)
      .post("/api/admin/acessos/sair")
      .set(auth(client.accessToken))
      .send({ agentId: leave, attemptId: randomUUID() });
    expect(result.status).toBe(200);
    expect(result.body.items).toHaveLength(1);
    expect(result.body.items[0]).toMatchObject({
      agentId: leave,
      outcome: "removed",
      trainingPreserved: true,
    });
    expect(await hub.hasApprovedAccess(client.clientId, keep)).toBe(true);
    expect(await hub.hasApprovedAccess(client.clientId, leave)).toBe(false);
    expect(
      [...hub.fontes.values()].filter((row) => row.trained && row.personaId === personaId),
    ).toHaveLength(2);
  });

  it("reconciles a batch without resending and does not treat the hub message as per-item proof", async () => {
    const client = hub.seedClient();
    const owner = hub.seedOwner();
    const first = hub.seedAgent(owner.ownerUserId);
    const second = hub.seedAgent(owner.ownerUserId);
    const missing = randomUUID();
    hub.grantAccess(client.clientId, first);
    hub.grantAccess(client.clientId, second);
    const attemptId = randomUUID();
    const before = hub.leaveWriterCalls;

    const lote = await request(app)
      .post("/api/admin/acessos/sair-lote")
      .set(auth(client.accessToken))
      .send({ agentIds: [first, second, first, missing], attemptId });
    expect(lote.status).toBe(200);
    expect(lote.body.resent).toBe(false);
    expect(lote.body.hubMessageIsProof).toBe(false);
    expect(lote.body.hubMessage).toBe("Client agent accesses removed successfully");
    expect(lote.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ agentId: first, outcome: "removed" }),
        expect.objectContaining({ agentId: second, outcome: "removed" }),
        expect.objectContaining({ agentId: missing, outcome: "absent" }),
      ]),
    );
    expect(hub.leaveWriterCalls).toBe(before + 1);

    const replay = await request(app)
      .post("/api/admin/acessos/sair-lote")
      .set(auth(client.accessToken))
      .send({ agentIds: [first, second, missing], attemptId });
    expect(replay.status).toBe(200);
    expect(replay.body.nextAction).toBe("conferir");
    expect(replay.body.resent).toBe(false);
    expect(hub.leaveWriterCalls).toBe(before + 1);
  });

  it("reconciles a lost leave response via conferir without a second leave", async () => {
    const client = hub.seedClient();
    const owner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(client.clientId, agentId);
    const attemptId = randomUUID();
    const before = hub.leaveWriterCalls;

    const leave = await request(app)
      .post("/api/admin/acessos/sair")
      .set(auth(client.accessToken))
      .send({ agentId, attemptId });
    expect(leave.status).toBe(200);
    expect(leave.body.resent).toBe(false);
    expect(hub.leaveWriterCalls).toBe(before + 1);

    const conferir = await request(app)
      .post("/api/admin/acessos/sair/conferir")
      .set(auth(client.accessToken))
      .send({ attemptId });
    expect(conferir.status).toBe(200);
    expect(conferir.body.nextAction).toBe("conferir");
    expect(conferir.body.resent).toBe(false);
    expect(conferir.body.items).toEqual(leave.body.items);
    expect(hub.leaveWriterCalls).toBe(before + 1);
    expect(GESTAO_MCP_ROTAS_F02.sairConferir).toBe("POST /api/admin/acessos/sair/conferir");
  });

  it("never copies the hub credential into the source and keeps the pair-only write", async () => {
    const client = hub.seedClient();
    const other = hub.seedClient();
    const owner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(client.clientId, agentId);
    const personaId = randomUUID();
    const sourceId = randomUUID();
    const fonte = hub.seedFonte({
      sourceId,
      personaId,
      clientId: client.clientId,
      agentId,
      name: "Vendas token",
      dialect: "mssql",
      identityHash: "hash-token",
      trained: true,
      hasPublications: false,
      hasRegistrationReceipt: true,
      authorizationVersion: 3,
      technicalToken: "fonte-secreta",
    });

    const forbidden = await request(app)
      .put("/api/admin/acessos/credencial-hub")
      .set(auth(other.accessToken))
      .send({ agentId, clientToken: "stolen" });
    expect(forbidden.status).toBe(403);

    const written = await request(app)
      .put("/api/admin/acessos/credencial-hub")
      .set(auth(client.accessToken))
      .send({ agentId, clientToken: "hub-only-token" });
    expect(written.status).toBe(200);
    expect(written.body.fillsSource).toBe(false);
    expect((await hub.get(personaId, sourceId))?.technicalTokenFingerprint).toBe(
      fonte.technicalTokenFingerprint,
    );

    const read = await request(app)
      .post("/api/admin/acessos/credencial-hub/consultar")
      .set(auth(client.accessToken))
      .send({ agentId });
    expect(read.status).toBe(200);
    expect(read.body.value).toBe("hub-only-token");
    expect(read.body.fillsSource).toBe(false);
    expect(read.headers["cache-control"]).toMatch(/no-store/i);
  });

  it("revokes only the chosen pair and lists only approved clients of the owner's agent", async () => {
    const sul = hub.seedClient();
    const norte = hub.seedClient();
    const owner = hub.seedOwner();
    const otherOwner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(sul.clientId, agentId);
    hub.grantAccess(norte.clientId, agentId);

    const listed = await request(app)
      .get(`/api/gestao/agentes/${agentId}/clientes`)
      .set(auth(owner.accessToken));
    expect(listed.status).toBe(200);
    expect(listed.body.clients).toHaveLength(2);

    const foreign = await request(app)
      .get(`/api/gestao/agentes/${agentId}/clientes`)
      .set(auth(otherOwner.accessToken));
    expect(foreign.status).toBe(403);

    const foreignRevoke = await request(app)
      .post(`/api/gestao/agentes/${agentId}/clientes/${sul.clientId}/revogar`)
      .set(auth(otherOwner.accessToken));
    expect(foreignRevoke.status).toBe(403);
    expect(foreignRevoke.body.error.code).toBe("GESTAO_FORBIDDEN");
    expect(foreignRevoke.body.error.httpStatus).toBe(403);
    expect(await hub.hasApprovedAccess(sul.clientId, agentId)).toBe(true);

    const revoked = await request(app)
      .post(`/api/gestao/agentes/${agentId}/clientes/${sul.clientId}/revogar`)
      .set(auth(owner.accessToken));
    expect(revoked.status).toBe(200);
    expect(revoked.body.outcome).toBe("removed");
    expect(await hub.hasApprovedAccess(sul.clientId, agentId)).toBe(false);
    expect(await hub.hasApprovedAccess(norte.clientId, agentId)).toBe(true);
  });

  it("rotates the correct source credential through M04 and preserves training", async () => {
    const client = hub.seedClient();
    const owner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(client.clientId, agentId);
    const personaId = randomUUID();
    const sourceId = randomUUID();
    hub.seedFonte({
      sourceId,
      personaId,
      clientId: client.clientId,
      agentId,
      name: "Vendas rotacao",
      dialect: "postgres",
      identityHash: "phys-1",
      trained: true,
      hasPublications: true,
      hasRegistrationReceipt: true,
      authorizationVersion: 4,
      technicalToken: "old-fonte",
    });

    const rotated = await request(app)
      .post(`/api/admin/personas/${personaId}/fontes/${sourceId}/rotacionar`)
      .set(auth(client.accessToken))
      .send({ expectedVersion: 4, technicalToken: "new-fonte" });
    expect(rotated.status).toBe(200);
    expect(rotated.body).toMatchObject({
      kind: "manutencao_fonte",
      action: "rotate",
      trainingPreserved: true,
      identityUnchanged: true,
      accountUnchanged: true,
      replacementSourceId: null,
    });
    expect((await hub.get(personaId, sourceId))?.trained).toBe(true);
    expect((await hub.get(personaId, sourceId))?.authorizationVersion).toBe(5);
  });

  it("refuses rotation when M04 observes another account", async () => {
    const client = hub.seedClient();
    const owner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(client.clientId, agentId);
    const personaId = randomUUID();
    const sourceId = randomUUID();
    hub.seedFonte({
      sourceId,
      personaId,
      clientId: client.clientId,
      agentId,
      name: "Vendas mismatch",
      dialect: "sybase",
      identityHash: "phys-2",
      trained: true,
      hasPublications: false,
      hasRegistrationReceipt: true,
      authorizationVersion: 1,
      technicalToken: "fonte",
    });
    hub.observedClientIdOverride = randomUUID();
    const refused = await request(app)
      .post(`/api/admin/personas/${personaId}/fontes/${sourceId}/rotacionar`)
      .set(auth(client.accessToken))
      .send({ expectedVersion: 1, technicalToken: "other-account-token" });
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe("GESTAO_ACCOUNT_MISMATCH");
    expect((await hub.get(personaId, sourceId))?.authorizationVersion).toBe(1);
    hub.observedClientIdOverride = null;
  });

  it("replaces without transferring training and deletes only an eligible empty source", async () => {
    const client = hub.seedClient();
    const owner = hub.seedOwner();
    const agentId = hub.seedAgent(owner.ownerUserId);
    hub.grantAccess(client.clientId, agentId);
    const personaId = randomUUID();
    const trainedId = randomUUID();
    const emptyId = randomUUID();
    hub.seedFonte({
      sourceId: trainedId,
      personaId,
      clientId: client.clientId,
      agentId,
      name: "Treinada",
      dialect: "postgres",
      identityHash: "old-phys",
      trained: true,
      hasPublications: true,
      hasRegistrationReceipt: true,
      authorizationVersion: 2,
      technicalToken: "trained-token",
    });
    hub.seedFonte({
      sourceId: emptyId,
      personaId,
      clientId: client.clientId,
      agentId,
      name: "Vazia",
      dialect: "postgres",
      identityHash: "empty-phys",
      trained: false,
      hasPublications: false,
      hasRegistrationReceipt: true,
      authorizationVersion: 1,
      technicalToken: "empty-token",
    });

    const replaced = await request(app)
      .post(`/api/admin/personas/${personaId}/fontes/${trainedId}/substituir`)
      .set(auth(client.accessToken))
      .send({
        expectedVersion: 2,
        technicalToken: "replacement-token",
        identityHash: "new-phys",
      });
    expect(replaced.status).toBe(200);
    expect(replaced.body.trainingPreserved).toBe(false);
    expect(replaced.body.replacementSourceId).toEqual(expect.any(String));
    expect((await hub.get(personaId, trainedId))?.trained).toBe(true);

    const blocked = await request(app)
      .post(`/api/admin/personas/${personaId}/fontes/${trainedId}/excluir`)
      .set(auth(client.accessToken))
      .send({ expectedVersion: 2, confirmedSourceId: trainedId });
    expect(blocked.status).toBe(403);

    const deleted = await request(app)
      .post(`/api/admin/personas/${personaId}/fontes/${emptyId}/excluir`)
      .set(auth(client.accessToken))
      .send({ expectedVersion: 1, confirmedSourceId: emptyId });
    expect(deleted.status).toBe(200);
    expect(deleted.body.action).toBe("delete");
    expect(await hub.get(personaId, emptyId)).toBeNull();
  });

  it("does not treat CIMD I02 identifiers as public registration or agent access", async () => {
    const client = hub.seedClient();
    const refused = await request(app)
      .post("/api/admin/acessos/sair")
      .set(auth(client.accessToken))
      .send({ agentId: "asdk_app_not-an-agent", attemptId: randomUUID() });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe("GESTAO_VALIDATION");
    expect(GESTAO_F02_PIN_GAPS).toContain("CIMD_I02_IS_NOT_PUBLIC_REGISTRATION");
  });

  it("does not mount /management/* and reports isolated port 5308", async () => {
    const production = readFileSync(resolve("src/composition/compose-gestao-f02.ts"), "utf8");
    expect(production).toContain("GESTAO_F02_PORT = 5308");
    expect(gestaoF02MountsManagementRoutes(app)).toBe(false);
    expect(GESTAO_F02_PORTS.mcp).toBe(5308);

    const health = await request(app).get("/api/f02/health");
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({
      isolated: true,
      task: "F02",
      port: 5308,
      managementRoutesMounted: false,
    });
  });

  it.skip("Playwright UI: F02 worktree does not serve the Vue console for leave/revoke", () => {
    expect.fail("UI Vue de F02 fica para W01/W03; skip honesto.");
  });

  it.skip("Prisma two replicas: isolated F02 does not prove V22 cache on the hub pin", () => {
    expect.fail("Duas réplicas Prisma ficam para Q01/I03; skip honesto.");
  });
});
