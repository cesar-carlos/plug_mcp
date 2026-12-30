import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { GestaoFailure } from "../../../src/domain/persona-v2/gestao/erros.js";
import type {
  GestaoPedidoActor,
  GestaoPedidoAuthority,
  GestaoPedidoAuthorityPort,
  GestaoPedidoSessionPort,
} from "../../../src/domain/ports/gestao-access-cycle.port.js";
import { GestaoPedidos } from "../../../src/application/persona-v2/gestao-pedidos.js";
import { GESTAO_PEDIDOS_ROTAS } from "../../../src/application/persona-v2/gestao-pedidos-rotas.js";
import {
  gestaoPedidosErrorHandler,
  registerGestaoPedidosRoutes,
} from "../../../src/infrastructure/http/gestao-pedidos-http.js";
import { MemoryGestaoAccessCycle } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-access-cycle.js";
import { gestaoRegistrationManifest } from "../../../src/composition/gestao-registration.js";

const clientId = randomUUID();
const agentId = randomUUID();
const otherAgent = randomUUID();
const ownerUserId = randomUUID();
const accountRef = "account-filial-sul";

class FakeSessions implements GestaoPedidoSessionPort {
  constructor(private readonly actors: ReadonlyMap<string, GestaoPedidoActor>) {}

  async require(sessionId: string, perfil: "cliente" | "gestao"): Promise<GestaoPedidoActor> {
    const actor = this.actors.get(sessionId);
    if (actor?.perfil !== perfil) {
      throw new GestaoFailure(
        "GESTAO_AUTH_REQUIRED",
        401,
        randomUUID(),
        "Perfil incorreto. A troca de perfil descarta a resposta anterior.",
      );
    }
    return actor;
  }

  async resolveAccount(
    actor: GestaoPedidoActor,
    ref: string,
  ): ReturnType<GestaoPedidoSessionPort["resolveAccount"]> {
    if (actor.accountRef !== ref) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Conta fora da sessão.");
    }
    return {
      accountRef: ref,
      clientId: actor.clientId ?? clientId,
      displayName: actor.displayName,
      status: "active",
      own: true,
    };
  }
}

function app(options?: {
  authority?: GestaoPedidoAuthorityPort;
  pageSize?: number;
  now?: () => number;
}) {
  const cycle = new MemoryGestaoAccessCycle({
    pageSize: options?.pageSize ?? 30,
    debounceMs: 60_000,
  });
  cycle.seedAgent({ clientId, agentId, ownerUserId, agentName: "Vendas" });
  cycle.seedAgent({ clientId, agentId: otherAgent, ownerUserId, agentName: "Estoque" });
  const actors = new Map<string, GestaoPedidoActor>([
    [
      "client",
      {
        sessionId: "client",
        perfil: "cliente",
        subjectId: clientId,
        clientId,
        userId: null,
        accountRef,
        displayName: "Filial Sul",
        hubAccessToken: "client-token",
      },
    ],
    [
      "owner",
      {
        sessionId: "owner",
        perfil: "gestao",
        subjectId: ownerUserId,
        clientId: null,
        userId: ownerUserId,
        accountRef: null,
        displayName: "Proprietário",
        hubAccessToken: "owner-token",
      },
    ],
  ]);
  const pedidos = new GestaoPedidos({
    sessions: new FakeSessions(actors),
    cycle,
    authority: options?.authority,
    now: options?.now,
  });
  const server = express();
  server.use(express.json());
  registerGestaoPedidosRoutes(server, {
    pedidos,
    session: (cookie, perfil) => {
      if (cookie?.includes("gestao=owner") && perfil === "gestao") return "owner";
      if (cookie?.includes("client=client") && perfil === "cliente") return "client";
      return "missing";
    },
  });
  server.use(gestaoPedidosErrorHandler);
  return { server, cycle, pedidos };
}

describe("M03 HTTP de pedidos para W01/T01", () => {
  it("recusa intenção divergente da rota ou do agente sem iniciar um pedido", async () => {
    const { server, cycle } = app();
    for (const patch of [
      { action: "invalid" },
      { accountRef: "outra" },
      { agentIds: [otherAgent] },
    ]) {
      await request(server)
        .post(`/api/admin/contas/${accountRef}/pedidos`)
        .set("Cookie", "client=client")
        .send({
          attemptId: randomUUID(),
          agentId,
          action: "request",
          requestId: null,
          expectedRevision: null,
          ...patch,
        })
        .expect(400);
    }
    expect(cycle.stored(clientId, agentId)).toMatchObject({
      requestId: "",
      estado: "absent",
      revision: 0,
    });
    expect(cycle.stored(clientId, otherAgent)).toMatchObject({
      requestId: "",
      estado: "absent",
      revision: 0,
    });
  });

  it("expõe as rotas do console sem montar compose", () => {
    expect(GESTAO_PEDIDOS_ROTAS.pedidosCliente).toContain("/pedidos");
    expect(GESTAO_PEDIDOS_ROTAS.revisaoPublica).toContain("revisao-acesso");
    expect(gestaoRegistrationManifest().mountedByP00).toBe(false);
  });

  it("solicitar não vira reenvio; página incompleta não é ausência; complete é boolean (V03/V04)", async () => {
    const { server, cycle } = app({ pageSize: 1 });
    const attemptId = randomUUID();
    const created = await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId,
        accountRef,
        agentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(created.status).toBe(200);
    expect(created.body.nextAction).toBe("follow");
    const again = await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(again.body.requestId).toBe(cycle.stored(clientId, agentId)?.requestId);
    expect(cycle.noticeCount).toBe(1);
    await cycle.requestAccess(clientId, [otherAgent]);
    const page = await request(server)
      .get(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client");
    expect(page.body.complete).toBe(false);
    expect(page.body).toHaveProperty("complete");
    expect(typeof page.body.complete).toBe("boolean");
    expect(page.body.items).toHaveLength(1);
    expect(
      await cycle.readPair({ clientId, agentId: otherAgent, viewer: "client" }),
    ).not.toBeNull();
  });

  it("recusa agente fora do teto da conta e não amplia a outra (V03)", async () => {
    const { server } = app({
      authority: {
        async read(): Promise<GestaoPedidoAuthority> {
          return { allowedAgentIds: [agentId], actions: new Set(["request", "resend"]) };
        },
      },
    });
    const denied = await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId: otherAgent,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("GESTAO_FORBIDDEN");
    expect(denied.body.error.retry).toBe(false);
  });

  it("caixa do dono preenche accountRef com o clientId para o Vue não descartar o cartão", async () => {
    const { server } = app();
    const created = await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    expect(created.status).toBe(200);
    const inbox = await request(server).get("/api/gestao/pedidos").set("Cookie", "gestao=owner");
    expect(inbox.status).toBe(200);
    expect(inbox.body.complete).toBe(true);
    expect(inbox.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agentId,
          accountRef: clientId,
          status: "pending",
        }),
      ]),
    );
    expect(typeof inbox.body.items[0]?.requestId).toBe("string");
    expect(inbox.body.items[0]?.requestId?.length).toBeGreaterThan(0);
  });

  it("sessão Client não lê a caixa do proprietário (troca de perfil)", async () => {
    const { server } = app();
    const crossed = await request(server).get("/api/gestao/pedidos").set("Cookie", "client=client");
    expect(crossed.status).toBe(401);
    expect(crossed.body.error.code).toBe("GESTAO_AUTH_REQUIRED");
  });

  it("GET de revisão não inclui e-mail e não grava; replay não gera outro attemptId (V05)", async () => {
    const { server, cycle } = app();
    await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    const stored = cycle.stored(clientId, agentId)!;
    const codigo = cycle.lastTokenFor(stored.requestId)!;
    const notices = cycle.noticeCount;
    const review = await request(server).get(
      `/api/gestao/revisao-acesso?codigo=${encodeURIComponent(codigo)}`,
    );
    expect(review.status).toBe(200);
    expect(review.body.handle).toBeTruthy();
    expect(review.body).not.toHaveProperty("clientEmail");
    expect(cycle.noticeCount).toBe(notices);
    const attemptId = randomUUID();
    const staleDecide = await request(server)
      .post(`/api/gestao/pedidos/${stored.requestId}/decisao`)
      .set("Cookie", "gestao=owner")
      .send({
        attemptId: randomUUID(),
        requestId: stored.requestId,
        expectedRevision: stored.revision + 5,
        decision: "approve",
      });
    expect(staleDecide.status).toBe(409);
    expect(staleDecide.body.error.code).toBe("GESTAO_VERSION_CONFLICT");
    const first = await request(server)
      .post(`/api/gestao/pedidos/${stored.requestId}/decisao`)
      .set("Cookie", "gestao=owner")
      .send({
        attemptId,
        requestId: stored.requestId,
        expectedRevision: stored.revision,
        decision: "approve",
      });
    expect(first.body.status).toBe("confirmed");
    const replay = await request(server)
      .post(`/api/gestao/pedidos/${stored.requestId}/decisao`)
      .set("Cookie", "gestao=owner")
      .send({
        attemptId,
        requestId: stored.requestId,
        expectedRevision: stored.revision,
        decision: "approve",
      });
    expect(replay.body.status).toBe("lost_response");
    expect(replay.body.nextAction).toBe("check_attempt");
    expect(replay.body.attemptId).toBe(attemptId);
    const conferir = await request(server)
      .get(`/api/gestao/tentativas/${attemptId}`)
      .set("Cookie", "gestao=owner");
    expect(conferir.body.status).toBe("lost_response");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("approved");
  });

  it("readPair resolve accountRef pela sessão M02, nunca como clientId", async () => {
    const { pedidos, cycle } = app();
    await cycle.requestAccess(clientId, [agentId]);
    expect(accountRef).not.toBe(clientId);
    const viaRef = await pedidos.readPair({ sessionId: "client", accountRef, agentId });
    expect(viaRef?.clientId).toBe(clientId);
    expect(viaRef?.agentId).toBe(agentId);
    await expect(
      pedidos.readPair({ sessionId: "client", accountRef: clientId, agentId }),
    ).rejects.toMatchObject({ code: "GESTAO_FORBIDDEN" });
  });

  it("handle público expira no TTL da sessão e não persiste attemptId", async () => {
    let now = Date.now();
    const { server, cycle } = app({ now: () => now });
    await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    const stored = cycle.stored(clientId, agentId)!;
    const codigo = cycle.lastTokenFor(stored.requestId)!;
    const review = await request(server).get(
      `/api/gestao/revisao-acesso?codigo=${encodeURIComponent(codigo)}`,
    );
    expect(review.status).toBe(200);
    expect(review.body.handle).toBeTruthy();
    expect(review.body).not.toHaveProperty("attemptId");
    now += 15 * 60 * 1000 + 1;
    const expired = await request(server).post("/api/gestao/revisao-acesso/decisao").send({
      handle: review.body.handle,
      attemptId: randomUUID(),
      requestId: stored.requestId,
      expectedRevision: stored.revision,
      decision: "approve",
    });
    expect(expired.status).toBe(409);
    expect(expired.body.error.code).toBe("GESTAO_VERSION_CONFLICT");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("pending");
  });

  it("rodada reaberta recusa requestId sem publicRef nem revisão", async () => {
    const { server, cycle } = app();
    await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    const stored = cycle.stored(clientId, agentId)!;
    await cycle.decide({
      attemptId: randomUUID(),
      requestId: stored.requestId,
      expectedRevision: stored.revision,
      action: "reject",
      actorUserId: ownerUserId,
    });
    await cycle.requestAccess(clientId, [agentId]);
    const reopened = cycle.stored(clientId, agentId)!;
    const retry = await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos/${reopened.requestId}/reenviar`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "resend",
        requestId: reopened.requestId,
        expectedRevision: null,
      });
    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe("GESTAO_VERSION_CONFLICT");
    const staleRevision = await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos/${reopened.requestId}/reenviar`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "resend",
        requestId: reopened.requestId,
        expectedRevision: 1,
      });
    expect(staleRevision.status).toBe(409);
    expect(staleRevision.body.error.code).toBe("GESTAO_VERSION_CONFLICT");
  });

  it("GET tentativas após unknown conserva o desfecho, distinto de lost_response", async () => {
    const { server, cycle } = app();
    const attemptId = randomUUID();
    const first = await cycle.decide({
      attemptId,
      requestId: randomUUID(),
      expectedRevision: 1,
      action: "approve",
      actorUserId: ownerUserId,
    });
    expect(first.estado).toBe("unknown");
    const conferir = await request(server)
      .get(`/api/gestao/tentativas/${attemptId}`)
      .set("Cookie", "gestao=owner");
    expect(conferir.status).toBe(200);
    expect(conferir.body.status).toBe("unknown");
    expect(conferir.body.status).not.toBe("lost_response");
    expect(conferir.body.status).not.toBe("forbidden");
    expect(conferir.body.attemptId).toBe(attemptId);
  });

  it("POST replay após unknown conserva unknown; lost_response só após efeito", async () => {
    const { server, cycle } = app();
    const unknownAttempt = randomUUID();
    const unknownDecision = {
      attemptId: unknownAttempt,
      requestId: randomUUID(),
      expectedRevision: 1,
      action: "approve" as const,
      actorUserId: ownerUserId,
    };
    expect((await cycle.decide(unknownDecision)).estado).toBe("unknown");
    expect((await cycle.decide(unknownDecision)).estado).toBe("unknown");
    const conferirUnknown = await request(server)
      .get(`/api/gestao/tentativas/${unknownAttempt}`)
      .set("Cookie", "gestao=owner");
    expect(conferirUnknown.body.status).toBe("unknown");
    expect(conferirUnknown.body.status).not.toBe("lost_response");
  });

  it("decisão pública com revisão divergente não decide o pedido", async () => {
    const { server, cycle } = app();
    await request(server)
      .post(`/api/admin/contas/${accountRef}/pedidos`)
      .set("Cookie", "client=client")
      .send({
        attemptId: randomUUID(),
        accountRef,
        agentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      });
    const stored = cycle.stored(clientId, agentId)!;
    const codigo = cycle.lastTokenFor(stored.requestId)!;
    const review = await request(server).get(
      `/api/gestao/revisao-acesso?codigo=${encodeURIComponent(codigo)}`,
    );
    expect(review.status).toBe(200);
    const stale = await request(server)
      .post("/api/gestao/revisao-acesso/decisao")
      .send({
        handle: review.body.handle,
        attemptId: randomUUID(),
        requestId: stored.requestId,
        expectedRevision: stored.revision + 4,
        decision: "approve",
      });
    expect(stale.status).toBe(200);
    expect(stale.body.status).toBe("conflict");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("pending");
    const ok = await request(server).post("/api/gestao/revisao-acesso/decisao").send({
      handle: review.body.handle,
      attemptId: randomUUID(),
      requestId: stored.requestId,
      expectedRevision: stored.revision,
      decision: "approve",
    });
    expect(ok.body.status).toBe("confirmed");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("approved");
  });
});

it("decide após a centésima linha e exige o estado visto antes da reabertura", async () => {
  const { server, cycle } = app({ pageSize: 100 });
  const ids = Array.from({ length: 101 }, () => randomUUID());
  for (const id of ids)
    cycle.seedAgent({ clientId, agentId: id, ownerUserId, agentName: "Agente " + id });
  await cycle.requestAccess(clientId, ids);
  const owner = "/api/gestao/pedidos";
  const client = "/api/admin/contas/" + accountRef + "/pedidos";
  const first = await request(server).get(owner).set("Cookie", "gestao=owner").expect(200);
  expect(first.body).toMatchObject({ nextCursor: "2", pageVerified: true, complete: false });
  const second = await request(server)
    .get(owner + "?cursor=2")
    .set("Cookie", "gestao=owner")
    .expect(200);
  expect(second.body.items).toHaveLength(1);
  const row = second.body.items[0];
  expect(first.body.items).not.toContainEqual(row);
  const single = await request(server)
    .get(owner)
    .query({ requestId: row.requestId })
    .set("Cookie", "gestao=owner")
    .expect(200);
  expect(single.body.items).toEqual([row]);
  await request(server)
    .get(client + "?cursor=0")
    .set("Cookie", "client=client")
    .expect(400);
  await request(server)
    .post(owner + "/" + row.requestId + "/decisao")
    .set("Cookie", "gestao=owner")
    .send({
      attemptId: randomUUID(),
      requestId: row.requestId,
      expectedRevision: row.revision,
      decision: "reject",
    })
    .expect(200);
  const rejected = await request(server)
    .get(client)
    .query({ agentId: row.agentId })
    .set("Cookie", "client=client")
    .expect(200);
  expect(rejected.body.items[0]).toMatchObject({
    canReopen: true,
    status: "rejected",
    currentAccess: false,
  });
  const proof = {
    accountRef,
    agentId: row.agentId,
    requestId: row.requestId,
    action: "reopen",
    expectedRevision: rejected.body.items[0].revision,
  };
  const retry = client + "/" + row.requestId + "/reenviar";
  await request(server)
    .post(retry)
    .set("Cookie", "client=client")
    .send({ ...proof, attemptId: randomUUID(), expectedStatus: "revoked" })
    .expect(409);
  await request(server)
    .post(retry)
    .set("Cookie", "client=client")
    .send({ ...proof, attemptId: randomUUID(), expectedStatus: "rejected" })
    .expect(200);
  expect(cycle.stored(clientId, row.agentId)?.estado).toBe("pending");
});
