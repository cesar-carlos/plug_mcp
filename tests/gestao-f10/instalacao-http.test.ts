import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  createGestaoF10App,
  gestaoF10MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f10.js";
import { GESTAO_F10_ORIGIN, GESTAO_F10_PORTS } from "../helpers/gestao-f10/resources.js";
import { GestaoF10PinHub } from "../helpers/gestao-f10/pin-hub.js";

const proof = (): { installationId: string; installationSecret: string } => ({
  installationId: randomUUID(),
  installationSecret: randomBytes(32).toString("hex"),
});

const auth = (token: string): { Authorization: string } => ({
  Authorization: `Bearer ${token}`,
});

describe("F10 instalação HTTP isolado (V15 / H024 H064 H065)", () => {
  const hub = new GestaoF10PinHub();
  const { app, instalacao } = createGestaoF10App({ publicBaseUrl: GESTAO_F10_ORIGIN, hub });
  const owner = hub.seedOwner({ email: "owner@test.local", password: "Owner1234" });
  const other = hub.seedOwner({ email: "other@test.local", password: "Other1234" });
  const original = hub.seedAgent({ ownerUserId: owner.userId, installationVersion: 0 });
  const reserved = hub.seedAgent({
    ownerUserId: owner.userId,
    installationVersion: 0,
    reserved: true,
  });
  const foreign = hub.seedAgent({ ownerUserId: other.userId, installationVersion: 0 });
  let lastProof = proof();

  it("H024 proposes a one-time continuation without generating installation keys", async () => {
    const proposed = await request(app)
      .post(`/api/gestao/agentes/${original.agentId}/recuperacao/continuar`)
      .set(auth(owner.accessToken));
    expect(proposed.status).toBe(201);
    expect(proposed.body.action).toBe("recuperar_instalacao");
    expect(proposed.body.estado).toBe("pendente");
    expect(proposed.body.expectedInstallationVersion).toBe(0);
    expect(proposed.body.cooperacaoAgente).toBe(false);
    expect(JSON.stringify(proposed.body)).not.toMatch(/installationSecret|[a-f0-9]{64}/);
    expect(instalacao.storedSecrets()).toEqual([]);
  });

  it("H024 stays pending without installation proof and does not rotate", async () => {
    const proposed = await request(app)
      .post(`/api/gestao/agentes/${original.agentId}/recuperacao/continuar`)
      .set(auth(owner.accessToken));
    const pending = await request(app)
      .post(`/api/gestao/agentes/${original.agentId}/recuperar-instalacao`)
      .set(auth(owner.accessToken))
      .send({
        continuationId: proposed.body.continuationId,
        password: "Owner1234",
        expectedInstallationVersion: 0,
      });
    expect(pending.status).toBe(200);
    expect(pending.body.kind).toBe("pendente");
    expect(pending.body.rotated).toBe(false);
    expect(pending.body.registered).toBe(false);
    expect(pending.body.provisionalCleanup).toBe("not_requested");
    expect(pending.body.motivo).toBe("prova_instalacao_ausente");
    expect(original.installationVersion).toBe(0);
  });

  it("H024 rotates with owner reauth, preserves keys on the installation, and does not claim register or cleanup", async () => {
    const proposed = await request(app)
      .post(`/api/gestao/agentes/${original.agentId}/recuperacao/continuar`)
      .set(auth(owner.accessToken));
    lastProof = proof();
    const keys = lastProof;
    const rotated = await request(app)
      .post(`/api/gestao/agentes/${original.agentId}/recuperar-instalacao`)
      .set(auth(owner.accessToken))
      .send({
        continuationId: proposed.body.continuationId,
        password: "Owner1234",
        expectedInstallationVersion: 0,
        ...keys,
      });
    expect(rotated.status).toBe(200);
    expect(rotated.body.kind).toBe("rotacao");
    expect(rotated.body.rotated).toBe(true);
    expect(rotated.body.registered).toBe(false);
    expect(rotated.body.profileSynced).toBe(false);
    expect(rotated.body.sourceUsageRestored).toBe(false);
    expect(rotated.body.provisionalCleanup).toBe("not_requested");
    expect(rotated.body.installationVersion).toBe(1);
    expect(rotated.body.installationId).toBe(keys.installationId);
    expect(JSON.stringify(rotated.body)).not.toContain(keys.installationSecret);
    expect(instalacao.storedSecrets()).toEqual([]);
    expect(hub.fonteRecoverCalls).toBe(0);

    const replay = await request(app)
      .post(`/api/gestao/agentes/${original.agentId}/recuperar-instalacao`)
      .set(auth(owner.accessToken))
      .send({
        continuationId: proposed.body.continuationId,
        password: "Owner1234",
        expectedInstallationVersion: 0,
        ...keys,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.installationVersion).toBe(1);
    expect(original.installationVersion).toBe(1);

    const otherPair = await request(app)
      .post(`/api/gestao/agentes/${original.agentId}/recuperar-instalacao`)
      .set(auth(owner.accessToken))
      .send({
        continuationId: proposed.body.continuationId,
        password: "Owner1234",
        expectedInstallationVersion: 0,
        ...proof(),
      });
    expect(otherPair.status).toBe(409);
    expect(otherPair.body.error.motivo).toBe("instalacao_alterada");
  });

  it("H024 refuses foreign owner, bad password and reserved installation", async () => {
    const stolen = await request(app)
      .post(`/api/gestao/agentes/${foreign.agentId}/recuperacao/continuar`)
      .set(auth(owner.accessToken));
    expect(stolen.status).toBe(403);

    const proposed = await request(app)
      .post(`/api/gestao/agentes/${reserved.agentId}/recuperacao/continuar`)
      .set(auth(owner.accessToken));
    expect(proposed.status).toBe(201);
    const badPassword = await request(app)
      .post(`/api/gestao/agentes/${reserved.agentId}/recuperar-instalacao`)
      .set(auth(owner.accessToken))
      .send({
        continuationId: proposed.body.continuationId,
        password: "Wrong",
        expectedInstallationVersion: 0,
        ...proof(),
      });
    expect(badPassword.status).toBe(403);

    const blocked = await request(app)
      .post(`/api/gestao/agentes/${reserved.agentId}/recuperar-instalacao`)
      .set(auth(owner.accessToken))
      .send({
        continuationId: proposed.body.continuationId,
        password: "Owner1234",
        expectedInstallationVersion: 0,
        ...proof(),
      });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.motivo).toBe("reserva_ativa");
    expect(reserved.installationVersion).toBe(0);
  });

  it("H064 logs the installation in without treating login as register", async () => {
    const wrongSecret = await request(app)
      .post("/api/gestao/instalacao/login")
      .send({
        email: "owner@test.local",
        password: "Owner1234",
        agentId: original.agentId,
        installationId: lastProof.installationId,
        installationSecret: "0".repeat(64),
      });
    expect(wrongSecret.status).toBe(403);

    const login = await request(app)
      .post("/api/gestao/instalacao/login")
      .send({
        email: "owner@test.local",
        password: "Owner1234",
        agentId: original.agentId,
        ...lastProof,
      });
    expect(login.status).toBe(200);
    expect(login.body.loggedIn).toBe(true);
    expect(login.body.registered).toBe(false);
    expect(JSON.stringify(login.body)).not.toContain("accessToken");
    expect(JSON.stringify(login.body)).not.toContain(lastProof.installationSecret);

    hub.markRegistered(original.agentId);
    const registro = await request(app)
      .get(`/api/gestao/instalacao/${original.agentId}/registro`)
      .set(auth(hub.lastAgentAccessToken));
    expect(registro.status).toBe(200);
    expect(registro.body.registered).toBe(true);
    expect(registro.body.ownerUserId).toBe(owner.userId);
    expect(registro.body.registered).not.toBe(login.body.registered);
  });

  it("H065 requires Agent identity and refuses an old profile revision", async () => {
    const ownerProfile = await request(app)
      .patch(`/api/gestao/instalacao/${original.agentId}/perfil`)
      .set(auth(owner.accessToken))
      .send({ expectedProfileVersion: 0, name: "Novo nome" });
    expect(ownerProfile.status).toBe(403);
    expect(ownerProfile.body.error.motivo).toBe("identidade_nao_agent");

    const first = await request(app)
      .patch(`/api/gestao/instalacao/${original.agentId}/perfil`)
      .set(auth(hub.lastAgentAccessToken))
      .send({ expectedProfileVersion: 0, name: "Novo nome" });
    expect(first.status).toBe(200);
    expect(first.body.identity).toBe("agent");
    expect(first.body.profileVersion).toBe(1);
    expect(first.body.installationVersion).toBe(1);

    const second = await request(app)
      .patch(`/api/gestao/instalacao/${original.agentId}/perfil`)
      .set(auth(hub.lastAgentAccessToken))
      .send({ expectedProfileVersion: 1, name: "Nome dois" });
    expect(second.status).toBe(200);
    expect(second.body.profileVersion).toBe(2);
    expect(second.body.installationVersion).toBe(1);
    expect(second.body.profileVersion).not.toBe(second.body.installationVersion);

    const stale = await request(app)
      .patch(`/api/gestao/instalacao/${original.agentId}/perfil`)
      .set(auth(hub.lastAgentAccessToken))
      .send({ expectedProfileVersion: 1, name: "Outro" });
    expect(stale.status).toBe(409);
    expect(stale.body.error.motivo).toBe("revisao_perfil_antiga");
    expect(original.profileVersion).toBe(2);
  });

  it("does not mount F02 source recover, /management/* or /mcp/gestao", async () => {
    expect(gestaoF10MountsManagementRoutes(app)).toBe(false);
    expect(GESTAO_F10_PORTS.mcp).toBe(5398);
    const health = await request(app).get("/api/f10/health");
    expect(health.body).toMatchObject({
      isolated: true,
      task: "F10",
      port: 5398,
      managementRoutesMounted: false,
      mcpGestaoMounted: false,
      f03ProductionCatalog: false,
      f09AdminGlobal: false,
      liveSocketF04: false,
    });
    const fonte = await request(app)
      .post(`/api/admin/personas/${randomUUID()}/fontes/${randomUUID()}/recuperar`)
      .set(auth(owner.accessToken))
      .send({ expectedVersion: 1 });
    expect(fonte.status).toBe(404);
    expect(hub.fonteRecoverCalls).toBe(0);
    const management = await request(app).get("/api/v1/management/agents");
    expect(management.status).toBe(404);
    const mcpGestao = await request(app).post("/mcp/gestao");
    expect(mcpGestao.status).toBe(404);
    const compose = readFileSync(resolve("src/composition/compose-gestao-f10.ts"), "utf8");
    expect(compose).not.toMatch(/PlugServerRestAdapter|fontes\/.*recuperar/);
  });

  it.skip("V15 Windows plug_agente pairing and recover (cooperation unavailable; skip ≠ pass)", () => {
    expect(process.env.GESTAO_F10_PLUG_AGENTE).toBe("ready");
    expect.fail("plug_agente Windows cooperation is not available in this worktree");
  });

  it.skip("V15 reservation observed on another Prisma replica (no two-replica fixture; skip ≠ pass)", () => {
    expect(process.env.GESTAO_F10_PRISMA_REPLICAS).toBe("2");
    expect.fail("two Prisma replicas are not available in this worktree");
  });

  it.skip("V15 live socket F04 register after recover (no live socket; skip ≠ pass)", () => {
    expect(process.env.GESTAO_F10_LIVE_SOCKET).toBe("1");
    expect.fail("live socket F04 is not assumed in this worktree");
  });
});
