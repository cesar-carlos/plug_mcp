import { describe, it, expect, vi } from "vitest";
import { availableServices, createServices } from "./services";
import type { GestaoJson } from "./adapter";
import type { GestaoSession } from "./types";
import { GESTAO_CONTRACT_EXAMPLES } from "./contracts";
const id = "10000000-1000-4000-8000-000000000000";
const client: GestaoSession = {
  ...GESTAO_CONTRACT_EXAMPLES.clientWithAdditionalSession,
  capabilities: Array.from({ length: 10 }, (_, index) => "F" + String(index + 1).padStart(2, "0")),
};
const owner: GestaoSession = {
  ...client,
  profile: "management",
  actor: { ...client.actor, kind: "user", role: "owner" },
};
const admin: GestaoSession = { ...owner, actor: { ...owner.actor, role: "admin" } };
describe("Serviços do perfil", () => {
  it("mostra a versão da instalação do agente exato sem inferir registro ou perfil", async () => {
    const api = vi
      .fn<GestaoJson>()
      .mockResolvedValueOnce({ agentId: id, installationVersion: 0, profileVersion: 5 })
      .mockResolvedValueOnce({ agentId: id, registered: true, profileVersion: 4 })
      .mockResolvedValueOnce({ agentId: "outro", installationVersion: 1 });
    const services = createServices(api as GestaoJson, owner);
    expect(await services.installationVersion(id)).toBe(0);
    await expect(services.installationVersion(id)).rejects.toThrow();
    await expect(services.installationVersion(id)).rejects.toThrow();
    await expect(
      createServices(api as GestaoJson, client).installationVersion(id),
    ).rejects.toThrow();
    expect(api).toHaveBeenCalledTimes(3);
  });
  it("nega capacidades ausentes, conta bloqueada e métricas sem papel global", async () => {
    const api = vi.fn<GestaoJson>();
    expect(availableServices({ ...client, capabilities: [] })).toEqual([]);
    expect(availableServices({ ...admin, actor: { ...admin.actor, status: "blocked" } })).toEqual(
      [],
    );
    expect(availableServices(client)).toEqual(["F05", "F06"]);
    await expect(createServices(api as GestaoJson, owner).metrics()).rejects.toThrow();
    await expect(createServices(api as GestaoJson, owner).metricsFile()).rejects.toThrow();
    await expect(createServices(api as GestaoJson, admin).approved("../outro")).rejects.toThrow();
    expect(api).not.toHaveBeenCalled();
  });
  it("seleciona os campos permitidos e conserva a conta e o escopo pessoal", async () => {
    const api = vi
      .fn<GestaoJson>()
      .mockResolvedValueOnce({
        clients: [{ id, name: "Matriz", status: "active", secret: "sentinela" }],
      })
      .mockResolvedValueOnce({
        clients: [
          { clientId: id, approved: true },
          { clientId: "outro", approved: false },
        ],
      })
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({
        actions: [
          { actionId: "A", published: true, granted: true },
          { actionId: "B", published: true, granted: false },
        ],
      })
      .mockResolvedValueOnce({ agentId: id, registered: true })
      .mockResolvedValueOnce({ counters: { loginBlockedTotal: 3 } });
    const services = createServices(api as GestaoJson, admin);
    expect(await services.clients()).toEqual([{ id, name: "Matriz", status: "active" }]);
    expect(await services.approved(id)).toEqual([id]);
    await services.catalog("a&b", 2);
    expect(api.mock.calls[2]?.[0]).toBe(
      "/api/gestao/catalogo?scope=personal&page=2&pageSize=20&search=a%26b",
    );
    expect(await services.actions(id)).toEqual(["A"]);
    expect(await services.installation(id)).toBe(true);
    expect((await services.metrics()).loginBlockedTotal).toBe(3);
    api.mockResolvedValueOnce({ prometheus: "counter 3" });
    const file = await services.metricsFile();
    expect(file.type).toContain("text/plain");
    expect(file.size).toBe(9);
  });
  it("distingue falha de leitura e indisponibilidade e recusa comprovante divergente", async () => {
    const api = vi
      .fn<GestaoJson>()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValue({ available: false });
    const services = createServices(api as GestaoJson, owner);
    expect((await services.diagnostics()).map((row) => row.available)).toEqual([
      null,
      false,
      false,
      false,
      false,
    ]);
    api.mockResolvedValueOnce({ operationId: id, fingerprint: "b".repeat(64) });
    await expect(services.receipt(id, "a".repeat(64))).rejects.toThrow("divergente");
  });
  it("confere evento sem reenviar e verifica push sem inscrever", async () => {
    const api = vi
      .fn<GestaoJson>()
      .mockResolvedValueOnce({ eventName: "Teste", localRecipients: 2 })
      .mockResolvedValueOnce({ enabled: true, publicKey: null });
    const services = createServices(api as GestaoJson, client);
    expect(await services.event(id)).toEqual({ name: "Teste", count: 2 });
    expect(await services.pushAvailable()).toBe(false);
    expect(api.mock.calls).toEqual([
      ["/api/admin/eventos/conferir", { attemptId: id }],
      ["/api/admin/dispositivos/push-key"],
    ]);
  });
});
