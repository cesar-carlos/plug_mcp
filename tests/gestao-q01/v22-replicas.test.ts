import { describe, expect, it, vi } from "vitest";
import { GestaoQ01HubStore } from "../helpers/gestao-q01/hub-gateway.js";
import {
  GESTAO_Q01_ADMIN_TOKENS,
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
} from "../helpers/gestao-q01/identities.js";
import { gestaoQ01HubWorktreeAvailable } from "../helpers/gestao-q01/resources.js";

describe("Q01 V22 replicas", () => {
  it("does not serve revoked access from replica B after A revokes", async () => {
    const store = new GestaoQ01HubStore();
    const replicaA = store.replicaView("A");
    const replicaB = store.replicaView("B");
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    await store.decide(
      GESTAO_Q01_USERS.agentOwner.id,
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
      "approved",
    );
    replicaA.heat(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id);
    replicaB.heat(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id);
    expect(
      replicaB.cacheHas(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id),
    ).toBe(true);
    store.revoke(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id);
    const delivered = await store.deliver(
      "B",
      GESTAO_Q01_CLIENTS.filialSul,
      GESTAO_Q01_AGENTS.vendasOwned.id,
    );
    expect(delivered.state).toBe("revoked");
    expect(
      replicaB.cacheHas(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id),
    ).toBe(false);
  });

  it("blocks delivery on replica B after A blocks the client", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    await store.decide(
      GESTAO_Q01_USERS.agentOwner.id,
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
      "approved",
    );
    store.replicaView("B").heat(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id);
    store.blockClient(GESTAO_Q01_CLIENTS.filialSul.id);
    await expect(
      store
        .gateway("B")
        .login(GESTAO_Q01_CLIENTS.filialSul.email, GESTAO_Q01_CLIENTS.filialSul.password),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("holds beforeDelivery so in-flight results are not served after revocation", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    await store.decide(
      GESTAO_Q01_USERS.agentOwner.id,
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
      "approved",
    );
    store.barriers.enable("beforeDelivery");
    const inFlight = store.deliver(
      "B",
      GESTAO_Q01_CLIENTS.filialSul,
      GESTAO_Q01_AGENTS.vendasOwned.id,
    );
    await vi.waitFor(() => expect(store.barriers.waitingCount("beforeDelivery")).toBe(1));
    store.revoke(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id);
    store.barriers.release("beforeDelivery");
    expect((await inFlight).state).toBe("revoked");
  });

  it("keeps two Admin tokens distinct", () => {
    expect(GESTAO_Q01_ADMIN_TOKENS.global.userId).toBe(GESTAO_Q01_ADMIN_TOKENS.personal.userId);
    expect(GESTAO_Q01_ADMIN_TOKENS.global.scope).not.toBe(GESTAO_Q01_ADMIN_TOKENS.personal.scope);
  });

  it.skipIf(gestaoQ01HubWorktreeAvailable())(
    "skips HTTP replica processes until the hub worktree URLs are exported",
    () => {
      expect(process.env.GESTAO_Q01_HUB_A_URL).toBeUndefined();
    },
  );
});
