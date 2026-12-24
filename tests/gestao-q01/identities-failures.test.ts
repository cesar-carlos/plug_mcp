import { describe, expect, it } from "vitest";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_BROWSER_PROFILES,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_HOLDERS,
  GESTAO_Q01_USERS,
  listGestaoQ01Agents,
  listGestaoQ01Clients,
  similarNamedAgents,
} from "../helpers/gestao-q01/identities.js";
import {
  GESTAO_Q01_FAILURE_CATALOG,
  failuresForProfile,
} from "../helpers/gestao-q01/failure-catalog.js";
import {
  GESTAO_Q01_PORTS,
  GESTAO_Q01_SENTINEL,
  isGestaoQ01DatabaseName,
} from "../helpers/gestao-q01/resources.js";
import { GestaoQ01Barriers } from "../helpers/gestao-q01/barriers.js";

describe("Q01 fixtures", () => {
  it("keeps similar names with distinct IDs and separate holders", () => {
    const vendas = similarNamedAgents();
    expect(vendas).toHaveLength(3);
    expect(new Set(vendas.map((agent) => agent.id)).size).toBe(3);
    expect(GESTAO_Q01_CLIENTS.filialSul.name).toBe("Filial Sul");
    expect(GESTAO_Q01_CLIENTS.pending.name).toBe("Filial Sul");
    expect(GESTAO_Q01_CLIENTS.filialSul.id).not.toBe(GESTAO_Q01_CLIENTS.pending.id);
    expect(GESTAO_Q01_HOLDERS.personaResponsible.id).not.toBe(GESTAO_Q01_HOLDERS.sourceHolder.id);
    expect(GESTAO_Q01_HOLDERS.agentOwner.id).not.toBe(GESTAO_Q01_HOLDERS.cadastroManager.id);
    expect(GESTAO_Q01_USERS.agentOwner.hasClient).toBe(false);
    expect(GESTAO_Q01_USERS.ownerWithoutClient.hasPersona).toBe(false);
    expect(GESTAO_Q01_AGENTS.vendasOwned.databases).toHaveLength(2);
    expect(GESTAO_Q01_AGENTS.vendasOffline.online).toBe(false);
    expect(listGestaoQ01Clients().some((client) => client.status === "blocked")).toBe(true);
    expect(listGestaoQ01Agents().some((agent) => agent.kind === "foreign")).toBe(true);
    expect(GESTAO_Q01_BROWSER_PROFILES).toEqual(["client", "gestao"]);
  });

  it("reserves Q01 ports and rejects foreign database names", () => {
    expect(GESTAO_Q01_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_Q01_PORTS.hubReplicaA).not.toBe(GESTAO_Q01_PORTS.hubReplicaB);
    expect(isGestaoQ01DatabaseName("gestao_q01_mcp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa_test")).toBe(
      true,
    );
    expect(isGestaoQ01DatabaseName("persona_browser_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa_test")).toBe(
      false,
    );
    expect(GESTAO_Q01_SENTINEL).toContain("SENTINEL");
  });

  it("lists negatives for every profile", () => {
    const profiles = new Set(GESTAO_Q01_FAILURE_CATALOG.map((item) => item.profile));
    expect(profiles.has("client")).toBe(true);
    expect(profiles.has("cadastro-manager")).toBe(true);
    expect(profiles.has("agent-owner")).toBe(true);
    expect(profiles.has("admin-personal")).toBe(true);
    expect(failuresForProfile("blocked-client").length).toBeGreaterThan(0);
  });

  it("releases barrier waiters", async () => {
    const barriers = new GestaoQ01Barriers();
    barriers.enable("beforeSend");
    const held = barriers.hold("beforeSend");
    expect(barriers.waitingCount("beforeSend")).toBe(1);
    barriers.release("beforeSend");
    await held;
    expect(barriers.waitingCount("beforeSend")).toBe(0);
  });
});
