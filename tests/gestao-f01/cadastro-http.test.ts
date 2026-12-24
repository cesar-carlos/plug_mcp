import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createGestaoF01App,
  gestaoF01MountsManagementRoutes,
} from "../../src/composition/compose-gestao-f01.js";
import { GESTAO_F01_ORIGIN, GESTAO_F01_PORTS } from "../helpers/gestao-f01/resources.js";
import { GestaoF01PinHub } from "../helpers/gestao-f01/pin-hub.js";

const unique = (label: string): string =>
  `${label}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@test.com`;

describe("F01 cadastro HTTP isolado (V14)", () => {
  const hub = new GestaoF01PinHub();
  const { app } = createGestaoF01App({ publicBaseUrl: GESTAO_F01_ORIGIN, hub });
  const capture = hub.emails;

  afterEach(() => {
    hub.productionPublicResponses = true;
  });

  it("distinguishes 201 poll token from generic 202 and strips approval codes", async () => {
    const owner = hub.seedActiveOwner(unique("owner"));
    const email = unique("client");
    const created = await request(app).post("/api/publico/cadastro/cliente").send({
      ownerEmail: owner.email,
      email,
      password: "ClientRegPwd1",
      name: "Filial",
      lastName: "Sul",
    });
    expect(created.status).toBe(201);
    expect(created.body.outcome).toBe("submitted");
    expect(created.body.registrationPollToken).toEqual(expect.any(String));
    expect(created.body.approvalToken).toBeUndefined();
    expect(capture.latest("client-registration", owner.email)?.token).toEqual(expect.any(String));

    const duplicate = await request(app).post("/api/publico/cadastro/cliente").send({
      ownerEmail: owner.email,
      email,
      password: "ClientRegPwd1",
      name: "Filial",
      lastName: "Sul",
    });
    expect(duplicate.status).toBe(202);
    expect(duplicate.body.outcome).toBe("generic");
    expect(duplicate.body.registrationPollToken).toBeUndefined();
    expect(duplicate.body.approvalToken).toBeUndefined();
  });

  it("keeps unknown poll distinct from a refusal and GET review does not decide", async () => {
    const owner = hub.seedActiveOwner(unique("owner-review"));
    const email = unique("client-review");
    const created = await request(app).post("/api/publico/cadastro/cliente").send({
      ownerEmail: owner.email,
      email,
      password: "ClientRegPwd1",
      name: "Review",
      lastName: "Get",
    });
    const poll = created.body.registrationPollToken as string;
    const unknown = await request(app)
      .get("/api/publico/cadastro/cliente/status")
      .query({ token: "missing-poll-token-f01-0123456789" });
    expect(unknown.status).toBe(200);
    expect(unknown.body.status).toBe("unknown");
    expect(unknown.body.decides).toBe(false);

    const approval = capture.latest("client-registration", owner.email)?.token;
    const review = await request(app)
      .get("/publico/cadastro/cliente/revisao")
      .query({ token: approval });
    expect(review.status).toBe(200);
    expect(review.body.effectOnGet).toBe(false);
    expect(review.body.decisionEligible).toBe(true);

    const pending = await request(app)
      .get("/api/publico/cadastro/cliente/status")
      .query({ token: poll });
    expect(pending.body.status).toBe("pending");
  });

  it("H033: POST recusar consumes the code; replay and GET review do not decide; refused cadastro grants no agent", async () => {
    const owner = hub.seedActiveOwner(unique("owner-h033"));
    const email = unique("client-h033");
    const created = await request(app).post("/api/publico/cadastro/cliente").send({
      ownerEmail: owner.email,
      email,
      password: "ClientRegPwd1",
      name: "Recusa",
      lastName: "H033",
    });
    expect(created.status).toBe(201);
    expect(created.body.outcome).toBe("submitted");
    expect(created.body.registrationPollToken).toEqual(expect.any(String));
    expect(created.body.approvalToken).toBeUndefined();
    const poll = created.body.registrationPollToken as string;
    const approval = capture.latest("client-registration", owner.email)?.token;
    expect(approval).toBeDefined();

    const reviewBefore = await request(app)
      .get("/publico/cadastro/cliente/revisao")
      .query({ token: approval });
    expect(reviewBefore.status).toBe(200);
    expect(reviewBefore.body.effectOnGet).toBe(false);
    expect(reviewBefore.body.decisionEligible).toBe(true);
    expect(reviewBefore.body.approvalToken).toBeUndefined();
    const stillPending = await request(app)
      .get("/api/publico/cadastro/cliente/status")
      .query({ token: poll });
    expect(stillPending.body.status).toBe("pending");

    const refused = await request(app)
      .post("/api/publico/cadastro/cliente/recusar")
      .send({ token: approval, reason: "Fora do recorte" });
    expect(refused.status).toBe(200);
    expect(refused.body.decided).toBe(true);
    expect(refused.body.action).toBe("reject");
    expect(refused.body.approvalToken).toBeUndefined();

    const replayRefuse = await request(app)
      .post("/api/publico/cadastro/cliente/recusar")
      .send({ token: approval });
    expect(replayRefuse.status).toBeGreaterThanOrEqual(400);
    const replayApprove = await request(app)
      .post("/api/publico/cadastro/cliente/aprovar")
      .send({ token: approval });
    expect(replayApprove.status).toBeGreaterThanOrEqual(400);

    const reviewAfter = await request(app)
      .get("/publico/cadastro/cliente/revisao")
      .query({ token: approval });
    expect(reviewAfter.status).toBe(200);
    expect(reviewAfter.body.effectOnGet).toBe(false);
    expect(reviewAfter.body.decisionEligible).toBe(false);
    const rejected = await request(app)
      .get("/api/publico/cadastro/cliente/status")
      .query({ token: poll });
    expect(rejected.body.status).toBe("rejected");
    expect(rejected.body.decides).toBe(false);
    expect(hub.clientAccessToken(email)).toBeUndefined();
  });

  it("consumes the approval code once; poll never approves; cadastro grants no agent access", async () => {
    const owner = hub.seedActiveOwner(unique("owner-once"));
    const email = unique("client-once");
    const created = await request(app).post("/api/publico/cadastro/cliente").send({
      ownerEmail: owner.email,
      email,
      password: "ClientRegPwd1",
      name: "Once",
      lastName: "Client",
    });
    const poll = created.body.registrationPollToken as string;
    const approval = capture.latest("client-registration", owner.email)?.token;
    expect(approval).toBeDefined();

    const pollDecide = await request(app)
      .post("/api/publico/cadastro/cliente/aprovar")
      .send({ token: poll });
    expect(pollDecide.status).toBeGreaterThanOrEqual(400);

    const first = await request(app)
      .post("/api/publico/cadastro/cliente/aprovar")
      .send({ token: approval });
    expect(first.status).toBe(200);
    expect(first.body.decided).toBe(true);

    const second = await request(app)
      .post("/api/publico/cadastro/cliente/aprovar")
      .send({ token: approval });
    expect(second.status).toBeGreaterThanOrEqual(400);

    const access = hub.clientAccessToken(email);
    expect(access).toBeDefined();
    const agents = await request(app)
      .get("/api/admin/agentes")
      .set("Authorization", `Bearer ${access}`);
    expect(agents.status).toBe(200);
    expect(agents.body.agents).toEqual([]);
    expect(agents.body.total).toBe(0);
  });

  it("does not give the User requester an approval code and does not make the account admin", async () => {
    const email = unique("user");
    const created = await request(app).post("/api/publico/cadastro/user").send({
      email,
      password: "OwnerUserPwd1",
    });
    expect(created.status).toBe(201);
    expect(created.body.role).toBe("user");
    expect(created.body.role).not.toBe("admin");
    expect(created.body.approvalToken).toBeUndefined();
    expect(capture.latest("user-registration")?.token).toEqual(expect.any(String));

    const duplicate = await request(app).post("/api/publico/cadastro/user").send({
      email,
      password: "OwnerUserPwd1",
    });
    expect(duplicate.status).toBeGreaterThanOrEqual(400);
  });

  it("accepts generic recovery 202 without confirming the account", async () => {
    const missing = await request(app)
      .post("/api/publico/recuperacao/cliente")
      .send({ email: unique("missing-recovery") });
    expect(missing.status).toBe(202);
    expect(missing.body.message).toContain("If the account exists");
  });

  it("edits Client profile fields the pin exposes and refuses e-mail change", async () => {
    const owner = hub.seedActiveOwner(unique("owner-profile"));
    const email = unique("client-profile");
    await request(app).post("/api/publico/cadastro/cliente").send({
      ownerEmail: owner.email,
      email,
      password: "ClientRegPwd1",
      name: "Nome",
      lastName: "Antigo",
    });
    const approval = capture.latest("client-registration", owner.email)?.token;
    await request(app).post("/api/publico/cadastro/cliente/aprovar").send({ token: approval });
    const access = hub.clientAccessToken(email);
    const patched = await request(app)
      .patch("/api/admin/perfil")
      .set("Authorization", `Bearer ${access}`)
      .send({ name: "Novo", lastName: "Perfil" });
    expect(patched.status).toBe(200);
    const refused = await request(app)
      .patch("/api/admin/perfil")
      .set("Authorization", `Bearer ${access}`)
      .send({ email: "other@test.com" });
    expect(refused.status).toBe(400);
  });

  it("lets the owner approve a pending client without granting agent access", async () => {
    const owner = hub.seedActiveOwner(unique("owner-box"));
    const email = unique("client-box");
    const created = await request(app).post("/api/publico/cadastro/cliente").send({
      ownerEmail: owner.email,
      email,
      password: "ClientRegPwd1",
      name: "Caixa",
      lastName: "Owner",
    });
    expect(created.status).toBe(201);
    const ownerToken = hub.ownerAccessToken(owner.email);
    const listed = await request(app)
      .get("/api/gestao/clientes")
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(listed.status).toBe(200);
    expect(listed.body.total).toBe(1);
    const clientId = listed.body.clients[0].id as string;
    const approved = await request(app)
      .post(`/api/gestao/clientes/${clientId}/aprovacao`)
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(approved.status).toBe(200);
    const access = hub.clientAccessToken(email);
    const agents = await request(app)
      .get("/api/admin/agentes")
      .set("Authorization", `Bearer ${access}`);
    expect(agents.body.agents).toEqual([]);
  });

  it("does not treat oauthClients or CIMD fixtures as public registration", async () => {
    expect(hub.oauthClients).toEqual([]);
    const production = readFileSync(resolve("src/composition/compose-gestao-f01.ts"), "utf8");
    expect(production).not.toMatch(/oauthClients|cimd/i);
  });

  it("does not mount /management/* on the isolated app", () => {
    expect(gestaoF01MountsManagementRoutes(app)).toBe(false);
    expect(GESTAO_F01_PORTS.mcp).toBe(5298);
  });

  it.skip("Playwright UI: F01 worktree does not serve the Vue console for public cadastro", () => {
    expect(true).toBe(false);
  });

  it("H040 envia os bytes recebidos uma única vez e recusa campos extras, tipo e limite", async () => {
    const upload = vi
      .spyOn(hub, "uploadClientThumbnail")
      .mockResolvedValue({ status: 200, body: {} });
    try {
      const post = () =>
        request(app).post("/api/admin/foto").set("Authorization", "Bearer fixture");
      const bytes = Buffer.from("fixture");
      await post().attach("thumbnail", bytes, "x.png").expect(200);
      expect(upload).toHaveBeenCalledWith("fixture", bytes, "thumbnail.png");
      await post().attach("thumbnail", bytes, "x.txt").expect(400);
      await post().attach("thumbnail", bytes, "x.png").field("extra", "1").expect(400);
      await post().attach("thumbnail", Buffer.alloc(2097153), "x.png").expect(413);
      await post().send({}).expect(400);
      expect(upload).toHaveBeenCalledTimes(1);
    } finally {
      upload.mockRestore();
    }
  });

  it.skip("H040 multipart thumbnail against the live pin", () => {
    expect(true).toBe(false);
  });
});
