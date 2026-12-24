import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MemoryGestaoAccessCycle } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-access-cycle.js";
import { proveAccessRequestRound } from "../../../src/domain/persona-v2/gestao/access-round.js";
import { H02_CONTRACT_VERSION } from "../../../src/application/persona-v2/gestao/h02-contract.js";

const clientId = randomUUID();
const agentId = randomUUID();
const ownerUserId = randomUUID();

const cycleWithPair = (): MemoryGestaoAccessCycle => {
  const cycle = new MemoryGestaoAccessCycle({ debounceMs: 60_000 });
  cycle.seedAgent({ clientId, agentId, ownerUserId });
  return cycle;
};

describe("M03 ciclo H02 em memória", () => {
  it("espelha o contrato H02 Pedido/Decisão/Comprovante", () => {
    expect(H02_CONTRACT_VERSION).toBe("h02.access-cycle.v1");
  });

  it("mantém um par pendente e classifica reenvio na janela como debounced (V04)", async () => {
    const cycle = cycleWithPair();
    const first = await cycle.requestAccess(clientId, [agentId]);
    expect(first.newRequests).toEqual([agentId]);
    expect(first.requested).toEqual([agentId]);
    expect(first.reopened).toEqual([]);
    expect(first.debounced).toEqual([]);
    expect(cycle.noticeCount).toBe(1);
    const stored = cycle.stored(clientId, agentId);
    expect(stored?.publicRef).toBe(stored?.requestId);
    const second = await cycle.requestAccess(clientId, [agentId]);
    expect(second.debounced).toEqual([agentId]);
    expect(second.requested).toEqual([]);
    expect(cycle.noticeCount).toBe(1);
    const pair = await cycle.readPair({ clientId, agentId, viewer: "client" });
    expect(pair?.estado).toBe("pending");
    expect(pair?.eligibleActions).toEqual(["acompanhar"]);
  });

  it("não interpreta página incompleta como ausência do pedido (V04)", async () => {
    const cycle = new MemoryGestaoAccessCycle({ pageSize: 1 });
    const agentB = randomUUID();
    cycle.seedAgent({ clientId, agentId, ownerUserId, agentName: "Vendas" });
    cycle.seedAgent({ clientId, agentId: agentB, ownerUserId, agentName: "Compras" });
    await cycle.requestAccess(clientId, [agentId, agentB]);
    const page = await cycle.listClientRequests({ clientId, filters: { pageSize: 1 } });
    expect(page.complete).toBe(false);
    expect(page.items).toHaveLength(1);
    const missing = page.items.some((item) => item.pedido.agentId === agentB) ? agentId : agentB;
    expect(await cycle.readPair({ clientId, agentId: missing, viewer: "client" })).not.toBeNull();
  });

  it("reabertura troca publicRef; requestId sozinho sem revisão conflita (V05)", async () => {
    const cycle = cycleWithPair();
    await cycle.requestAccess(clientId, [agentId]);
    const first = cycle.stored(clientId, agentId)!;
    await cycle.decide({
      attemptId: randomUUID(),
      requestId: first.requestId,
      expectedRevision: first.revision,
      action: "reject",
      actorUserId: ownerUserId,
    });
    await cycle.requestAccess(clientId, [agentId]);
    const reopened = cycle.stored(clientId, agentId)!;
    expect(reopened.publicRef).toBe(reopened.roundId);
    expect(reopened.publicRef).not.toBe(reopened.requestId);
    const withoutProof = proveAccessRequestRound({
      requestId: reopened.requestId,
      pedido: reopened,
    });
    expect(withoutProof.ok).toBe(false);
    if (!withoutProof.ok) {
      expect(withoutProof.reason).toBe("conflict");
    }
    expect(
      proveAccessRequestRound({
        requestId: reopened.requestId,
        pedido: reopened,
        expectedRevision: reopened.revision,
      }).ok,
    ).toBe(true);
    const wrongRevision = proveAccessRequestRound({
      requestId: reopened.requestId,
      pedido: reopened,
      expectedRevision: reopened.revision + 1,
    });
    expect(wrongRevision.ok).toBe(false);
    if (!wrongRevision.ok) {
      expect(wrongRevision.reason).toBe("conflict");
    }
  });

  it("replay da mesma tentativa devolve lost_response sem novo efeito (V05)", async () => {
    const cycle = cycleWithPair();
    await cycle.requestAccess(clientId, [agentId]);
    const stored = cycle.stored(clientId, agentId)!;
    const attemptId = randomUUID();
    const decision = {
      attemptId,
      requestId: stored.requestId,
      expectedRevision: stored.revision,
      action: "approve" as const,
      actorUserId: ownerUserId,
    };
    const first = await cycle.decide(decision);
    expect(first.estado).toBe("approved");
    expect(cycle.noticeCount).toBe(2);
    const second = await cycle.decide(decision);
    expect(second.estado).toBe("lost_response");
    expect(second.nextAction).toBe("conferir");
    expect(second.attemptId).toBe(attemptId);
    expect(cycle.noticeCount).toBe(2);
    const conferir = await cycle.readAttempt(attemptId);
    expect(conferir?.estado).toBe("lost_response");
  });

  it("pedido ausente devolve unknown, distinto de lost_response", async () => {
    const cycle = cycleWithPair();
    const missing = await cycle.decide({
      attemptId: randomUUID(),
      requestId: randomUUID(),
      expectedRevision: 1,
      action: "approve",
      actorUserId: ownerUserId,
    });
    expect(missing.estado).toBe("unknown");
    expect(missing.estado).not.toBe("lost_response");
  });

  it("POST replay após unknown conserva o desfecho; lost_response só após efeito", async () => {
    const cycle = cycleWithPair();
    const unknownAttempt = randomUUID();
    const unknownDecision = {
      attemptId: unknownAttempt,
      requestId: randomUUID(),
      expectedRevision: 1,
      action: "approve" as const,
      actorUserId: ownerUserId,
    };
    expect((await cycle.decide(unknownDecision)).estado).toBe("unknown");
    const replayUnknown = await cycle.decide(unknownDecision);
    expect(replayUnknown.estado).toBe("unknown");
    expect(replayUnknown.estado).not.toBe("lost_response");
    expect((await cycle.readAttempt(unknownAttempt))?.estado).toBe("unknown");
    await cycle.requestAccess(clientId, [agentId]);
    const stored = cycle.stored(clientId, agentId)!;
    const effectAttempt = randomUUID();
    const effectDecision = {
      attemptId: effectAttempt,
      requestId: stored.requestId,
      expectedRevision: stored.revision,
      action: "approve" as const,
      actorUserId: ownerUserId,
    };
    expect((await cycle.decide(effectDecision)).estado).toBe("approved");
    const replayEffect = await cycle.decide(effectDecision);
    expect(replayEffect.estado).toBe("lost_response");
    expect((await cycle.readAttempt(effectAttempt))?.estado).toBe("lost_response");
  });

  it("readAttempt após unknown conserva o comprovante, sem reescrever lost_response", async () => {
    const cycle = cycleWithPair();
    const attemptId = randomUUID();
    const missing = await cycle.decide({
      attemptId,
      requestId: randomUUID(),
      expectedRevision: 1,
      action: "approve",
      actorUserId: ownerUserId,
    });
    expect(missing.estado).toBe("unknown");
    const conferir = await cycle.readAttempt(attemptId);
    expect(conferir?.estado).toBe("unknown");
    expect(conferir?.estado).not.toBe("lost_response");
    expect(conferir?.attemptId).toBe(attemptId);
  });

  it("GET de revisão pública não escreve; status só vence a mesma rodada (V05)", async () => {
    const cycle = cycleWithPair();
    await cycle.requestAccess(clientId, [agentId]);
    const first = cycle.stored(clientId, agentId)!;
    const oldToken = cycle.lastTokenFor(first.requestId)!;
    const notices = cycle.noticeCount;
    cycle.expireToken(oldToken);
    const review = await cycle.readPublicReview(oldToken);
    expect(review?.currentRound).toBe(true);
    expect(cycle.noticeCount).toBe(notices);
    expect(cycle.stored(clientId, agentId)?.estado).toBe("pending");
    await cycle.readPublicStatus(oldToken);
    expect(cycle.stored(clientId, agentId)?.estado).toBe("expired");
    await cycle.requestAccess(clientId, [agentId]);
    const current = cycle.stored(clientId, agentId)!;
    expect(current.roundId).not.toBe(first.roundId);
    const status = await cycle.readPublicStatus(oldToken);
    expect(status?.currentRound).toBe(false);
    expect(status?.tokenStatus).toBe("expired");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("pending");
    expect(cycle.stored(clientId, agentId)?.roundId).toBe(current.roundId);
  });

  it("token público e caixa autenticada disputam a mesma rodada (V05)", async () => {
    const cycle = cycleWithPair();
    await cycle.requestAccess(clientId, [agentId]);
    const stored = cycle.stored(clientId, agentId)!;
    const token = cycle.lastTokenFor(stored.requestId)!;
    const approved = await cycle.decide({
      attemptId: randomUUID(),
      requestId: stored.requestId,
      expectedRevision: stored.revision,
      action: "approve",
      actorUserId: ownerUserId,
    });
    expect(approved.estado).toBe("approved");
    const publicReject = await cycle.rejectByPublicToken(token, randomUUID());
    expect(publicReject.estado).toBe("conflict");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("approved");
  });

  it("approve/reject por token público recusa sem prova válida e não decide", async () => {
    const cycle = cycleWithPair();
    await cycle.requestAccess(clientId, [agentId]);
    const stored = cycle.stored(clientId, agentId)!;
    const token = cycle.lastTokenFor(stored.requestId)!;
    const notices = cycle.noticeCount;
    const missing = await cycle.approveByPublicToken(token, randomUUID());
    expect(missing.estado).toBe("conflict");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("pending");
    expect(cycle.noticeCount).toBe(notices);
    const stale = await cycle.rejectByPublicToken(token, randomUUID(), {
      expectedRevision: stored.revision + 9,
    });
    expect(stale.estado).toBe("conflict");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("pending");
    expect(cycle.noticeCount).toBe(notices);
    const approved = await cycle.approveByPublicToken(token, randomUUID(), {
      expectedRevision: stored.revision,
    });
    expect(approved.estado).toBe("approved");
    expect(cycle.stored(clientId, agentId)?.estado).toBe("approved");
    expect(cycle.noticeCount).toBe(notices + 1);
  });
});

it("V05 exige a mesma revisão mesmo com a referência pública correta", () => {
  const pedido = {
    requestId: randomUUID(),
    revision: 3,
    publicRef: randomUUID(),
    roundId: randomUUID(),
  };
  const proof = {
    requestId: pedido.requestId,
    pedido,
    publicRef: pedido.publicRef,
    expectedRevision: 3,
  };
  expect(proveAccessRequestRound(proof).ok).toBe(true);
  expect(proveAccessRequestRound({ ...proof, expectedRevision: 2 }).ok).toBe(false);
  expect(proveAccessRequestRound({ ...proof, requestId: randomUUID() }).ok).toBe(false);
});
