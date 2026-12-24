import { describe, expect, it, vi } from "vitest";
import { GestaoQ01HubStore } from "../helpers/gestao-q01/hub-gateway.js";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
} from "../helpers/gestao-q01/identities.js";
import { failuresForScenario } from "../helpers/gestao-q01/failure-catalog.js";

describe("Q01 V05 decisions", () => {
  it("lets the agent owner decide and refuses the cadastro manager", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    await expect(
      store.decide(
        GESTAO_Q01_USERS.cadastroManager.id,
        GESTAO_Q01_CLIENTS.filialSul.id,
        GESTAO_Q01_AGENTS.vendasOwned.id,
        "approved",
      ),
    ).rejects.toMatchObject({ status: 403 });
    const decided = await store.decide(
      GESTAO_Q01_USERS.agentOwner.id,
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
      "approved",
    );
    expect(decided.state).toBe("approved");
    expect(store.notificationCount("decision:")).toBe(1);
  });

  it("keeps a concurrent opposite decision from winning after the first transition", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    const approved = store.decide(
      GESTAO_Q01_USERS.agentOwner.id,
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
      "approved",
    );
    await approved;
    await expect(
      store.decide(
        GESTAO_Q01_USERS.agentOwner.id,
        GESTAO_Q01_CLIENTS.filialSul.id,
        GESTAO_Q01_AGENTS.vendasOwned.id,
        "rejected",
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      store.record(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id)?.state,
    ).toBe("approved");
  });

  it("rejects an old e-mail token after a new round", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    const oldToken = store.record(
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
    )?.token;
    store.expireSelected(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id);
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    await expect(
      store.decide(
        GESTAO_Q01_USERS.agentOwner.id,
        GESTAO_Q01_CLIENTS.filialSul.id,
        GESTAO_Q01_AGENTS.vendasOwned.id,
        "approved",
        oldToken,
      ),
    ).rejects.toMatchObject({ status: 410 });
  });

  it("pauses after selecting expired rows so a decision can win the round", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    store.barriers.enable("afterExpiredSelection");
    const sweep = store.sweepExpired();
    await vi.waitFor(() => expect(store.barriers.waitingCount("afterExpiredSelection")).toBe(1));
    await store.decide(
      GESTAO_Q01_USERS.agentOwner.id,
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
      "approved",
    );
    store.barriers.release("afterExpiredSelection");
    expect(await sweep).toBe(0);
    expect(
      store.record(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id)?.state,
    ).toBe("approved");
  });

  it("holds atDecision so a lost response does not emit a second notification", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    store.barriers.enable("atDecision");
    const first = store.decide(
      GESTAO_Q01_USERS.agentOwner.id,
      GESTAO_Q01_CLIENTS.filialSul.id,
      GESTAO_Q01_AGENTS.vendasOwned.id,
      "approved",
    );
    await vi.waitFor(() => expect(store.barriers.waitingCount("atDecision")).toBe(1));
    expect(store.notificationCount("decision:")).toBe(0);
    store.barriers.release("atDecision");
    await first;
    expect(store.notificationCount("decision:")).toBe(1);
  });

  it("catalogues V05 negatives", () => {
    expect(failuresForScenario("V05").some((item) => item.profile === "cadastro-manager")).toBe(
      true,
    );
  });
});
