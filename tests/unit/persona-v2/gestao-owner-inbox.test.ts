import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GestaoOwnerInboxFromCycle } from "../../../src/application/persona-v2/gestao-owner-inbox.js";
import { MemoryGestaoAccessCycle } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-access-cycle.js";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
} from "../../helpers/gestao-q01/identities.js";

describe("T02 caixa sobre o ciclo H02/M03", () => {
  it("agentIds vazio é zero e filtra antes de paginar", async () => {
    const cycle = new MemoryGestaoAccessCycle({ debounceMs: 0 });
    const ownerUserId = GESTAO_Q01_USERS.agentOwner.id;
    cycle.seedAgent({
      clientId: GESTAO_Q01_CLIENTS.filialSul.id,
      agentId: GESTAO_Q01_AGENTS.vendasOwned.id,
      ownerUserId,
    });
    cycle.seedAgent({
      clientId: GESTAO_Q01_CLIENTS.matriz.id,
      agentId: GESTAO_Q01_AGENTS.vendasOffline.id,
      ownerUserId,
    });
    await cycle.requestAccess(GESTAO_Q01_CLIENTS.filialSul.id, [GESTAO_Q01_AGENTS.vendasOwned.id]);
    await cycle.requestAccess(GESTAO_Q01_CLIENTS.matriz.id, [GESTAO_Q01_AGENTS.vendasOffline.id]);
    const inbox = new GestaoOwnerInboxFromCycle(cycle);
    const none = await inbox.listReceived({
      ownerUserId,
      filters: { pageSize: 30 },
      grantedAgentIds: [],
    });
    expect(none.total).toBe(0);
    expect(none.items).toEqual([]);
    const page = await inbox.listReceived({
      ownerUserId,
      filters: { pageSize: 1 },
      grantedAgentIds: [GESTAO_Q01_AGENTS.vendasOwned.id],
    });
    expect(page.total).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.pedido.agentId).toBe(GESTAO_Q01_AGENTS.vendasOwned.id);
    const decided = await inbox.decideHuman({
      actorUserId: ownerUserId,
      decision: {
        attemptId: randomUUID(),
        requestId: page.items[0]!.pedido.requestId,
        expectedRevision: page.items[0]!.pedido.revision,
        action: "approve",
      },
    });
    expect(decided.estado).toBe("approved");
  });
});
