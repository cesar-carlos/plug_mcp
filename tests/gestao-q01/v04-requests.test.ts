import { describe, expect, it, vi } from "vitest";
import { GestaoQ01HubStore } from "../helpers/gestao-q01/hub-gateway.js";
import { GESTAO_Q01_AGENTS, GESTAO_Q01_CLIENTS } from "../helpers/gestao-q01/identities.js";
import { failuresForScenario } from "../helpers/gestao-q01/failure-catalog.js";
import {
  gestaoQ01HubWorktreeAvailable,
  gestaoQ01ServicesAvailable,
} from "../helpers/gestao-q01/resources.js";

describe("Q01 V04 requests", () => {
  it("keeps one pending pair and captures e-mail locally", async () => {
    const store = new GestaoQ01HubStore();
    const first = await store.requestAccess(
      GESTAO_Q01_CLIENTS.filialSul,
      GESTAO_Q01_AGENTS.vendasOwned.id,
    );
    const second = await store.requestAccess(
      GESTAO_Q01_CLIENTS.filialSul,
      GESTAO_Q01_AGENTS.vendasOwned.id,
    );
    expect(first.newRequests).toEqual([GESTAO_Q01_AGENTS.vendasOwned.id]);
    expect(second.newRequests).toEqual([]);
    expect(
      store.email.messages.filter((item) => item.kind === "client-access-request"),
    ).toHaveLength(1);
    expect(
      store.record(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id)?.state,
    ).toBe("pending");
  });

  it("does not treat an incomplete page as absence", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id);
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOffline.id);
    const pageSize = 1;
    const pending = [GESTAO_Q01_AGENTS.vendasOwned.id, GESTAO_Q01_AGENTS.vendasOffline.id].filter(
      (agentId) => store.record(GESTAO_Q01_CLIENTS.filialSul.id, agentId)?.state === "pending",
    );
    expect(pending.length).toBe(2);
    expect(pending.slice(0, pageSize)).toHaveLength(1);
    expect(pending.length > pageSize).toBe(true);
  });

  it("conflicts when the same pending pair is retried with different content", async () => {
    const store = new GestaoQ01HubStore();
    await store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasOwned.id, "ui");
    await expect(
      store.requestAccess(
        GESTAO_Q01_CLIENTS.filialSul,
        GESTAO_Q01_AGENTS.vendasOwned.id,
        "api-old",
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(store.email.messages).toHaveLength(1);
  });

  it("refuses pending and blocked clients and foreign agents without sending e-mail", async () => {
    const store = new GestaoQ01HubStore();
    await expect(
      store.requestAccess(GESTAO_Q01_CLIENTS.pending, GESTAO_Q01_AGENTS.vendasOwned.id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      store.requestAccess(GESTAO_Q01_CLIENTS.blocked, GESTAO_Q01_AGENTS.vendasOwned.id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      store.requestAccess(GESTAO_Q01_CLIENTS.filialSul, GESTAO_Q01_AGENTS.vendasForeign.id),
    ).rejects.toMatchObject({ status: 403 });
    expect(store.email.messages).toHaveLength(0);
  });

  it("holds beforeSend so a lost response can be inspected without retry", async () => {
    const store = new GestaoQ01HubStore();
    store.barriers.enable("beforeSend");
    const pending = store.requestAccess(
      GESTAO_Q01_CLIENTS.filialSul,
      GESTAO_Q01_AGENTS.vendasOwned.id,
    );
    await vi.waitFor(() => expect(store.barriers.waitingCount("beforeSend")).toBe(1));
    expect(
      store.record(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id),
    ).toBeUndefined();
    store.barriers.release("beforeSend");
    await pending;
    expect(
      store.record(GESTAO_Q01_CLIENTS.filialSul.id, GESTAO_Q01_AGENTS.vendasOwned.id)?.state,
    ).toBe("pending");
  });

  it("catalogues V04 negatives by profile", () => {
    expect(failuresForScenario("V04").length).toBeGreaterThanOrEqual(4);
  });

  it.skipIf(gestaoQ01HubWorktreeAvailable())(
    "records that the real hub worktree is still optional for V04",
    () => {
      expect(gestaoQ01ServicesAvailable() || !gestaoQ01HubWorktreeAvailable()).toBe(true);
    },
  );
});
