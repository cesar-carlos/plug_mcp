import { describe, expect, it, vi } from "vitest";
import {
  canRotateToken,
  directoryReads,
  ownerReadLabel,
  validReduction,
} from "../owner-token-reduction";
import { GESTAO_CONTRACT_EXAMPLES } from "./contracts";
import type { GestaoJson } from "./adapter";
import type { GestaoSession } from "./types";
import { createServices } from "./services";
import { type DirectoryChange, type DirectoryKind, checkPreview } from "./global-directory";

const agentId = "88888888-bbbb-4111-8222-222222222222";
const ownerId = "88888888-aaaa-4111-8222-222222222222";
const ticket = "88888888-cccc-4111-8222-222222222222";
const newOwnerId = "88888888-eeee-4111-8222-222222222222";
const revision = "3".repeat(64);
const expiresAt = new Date(Date.now() + 600000).toISOString();
const sample = GESTAO_CONTRACT_EXAMPLES.clientWithAdditionalSession;
const admin: GestaoSession = {
  ...sample,
  profile: "management",
  actor: { ...sample.actor, kind: "user", role: "admin" },
  capabilities: ["F09"],
};
const page = { items: [], page: 2, total: 100, pageSize: 20 };
describe("Diretório administrativo", () => {
  const scenarios: [DirectoryKind, string, string][] = [
    [
      "users",
      "diretorio?kind=users&page=2&pageSize=20&search=jo%C3%A3o%40email.test",
      " joão@email.test ",
    ],
    ["agents", "diretorio?kind=agents&page=2&pageSize=20", ""],
    ["clients", "diretorio?kind=clients&page=2&pageSize=20", ""],
    ["registrations", "diretorio?kind=registrations&page=2&pageSize=20", ""],
    ["audit", "auditoria?page=2&pageSize=20&search=a%26b", "a&b"],
    ["devices", "dispositivos?page=2&pageSize=20&search=" + ownerId, ownerId],
  ];
  it.each(scenarios)("pagina %s sem enviar dados a outras rotas", async (kind, url, search) => {
    const api = vi.fn<GestaoJson>().mockResolvedValue(page);
    expect(await createServices(api as GestaoJson, admin).globalDirectory(kind, 2, search)).toEqual(
      page,
    );
    expect(api).toHaveBeenCalledWith("/api/gestao/global/" + url);
  });
  it("impede consultas do proprietário comum, pesquisa inválida e página divergente", async () => {
    const api = vi.fn<GestaoJson>().mockResolvedValue(page);
    const service = createServices(api as GestaoJson, admin);
    const owner = { ...admin, actor: { ...admin.actor, role: "owner" as const } };
    await expect(
      createServices(api as GestaoJson, owner).globalDirectory("users", 2, ""),
    ).rejects.toThrow();
    await expect(service.globalDirectory("devices", 2, "Teste")).rejects.toThrow();
    expect(api).not.toHaveBeenCalled();
    await expect(service.globalDirectory("devices", 1, "")).rejects.toThrow();
  });
  const changes: DirectoryChange[] = [
    { kind: "registration", userId: agentId, decision: "approve", revision },
    { kind: "registration", userId: agentId, decision: "reject", revision },
    { kind: "transfer", agentId, newOwnerId, revision },
    { kind: "reactivate", agentId, revision },
    { kind: "revokeDevice", clientId: ownerId, installationId: agentId, revision: expiresAt },
  ];
  it.each(changes)(
    "confere $kind antes da autorização humana e envia somente o ticket",
    async (change) => {
      const target = {
        id: agentId,
        label: "Alvo",
        status:
          change.kind === "registration"
            ? "pending"
            : change.kind === "revokeDevice"
              ? "subscribed"
              : "inactive",
        ownerId,
        revision: change.revision,
      };
      const impact = { target, newOwner: { ...target, id: newOwnerId, status: "active" } };
      const result = { ticket, change, impact, expiresAt };
      const api = vi
        .fn<GestaoJson>()
        .mockResolvedValueOnce(result)
        .mockResolvedValueOnce({ confirmed: true });
      const service = createServices(api as GestaoJson, admin);
      const data = await service.globalPreview(change);
      expect(() =>
        checkPreview(
          {
            ...result,
            impact: { ...impact, target: { ...target, status: "active" } },
          },
          { review: "ai" },
        ),
      ).toThrow();
      if (change.kind === "transfer") {
        expect(() =>
          checkPreview(
            {
              ...result,
              impact: { ...impact, newOwner: { ...impact.newOwner, status: "blocked" } },
            },
            { review: "ai" },
          ),
        ).toThrow();
      }
      expect(api.mock.calls).toEqual([["/api/gestao/global/previa", change]]);
      expect(() =>
        checkPreview(
          { ...result, impact: { ...impact, target: { ...target, id: newOwnerId } } },
          { review: "ai" },
        ),
      ).toThrow();
      expect(() =>
        checkPreview({ ...result, change: { ...change, revision: "stale" } }, change),
      ).toThrow();
      expect(() =>
        checkPreview({ ...result, expiresAt: new Date(0).toISOString() }, change),
      ).toThrow();
      await service.globalConfirm(data.ticket);
      expect(api.mock.calls[1]).toEqual([
        "/api/gestao/global/confirmar",
        { ticket, confirmed: true },
      ]);
    },
  );
  it("não anuncia sucesso para uma confirmação sem comprovante", async () => {
    const api = vi.fn<GestaoJson>().mockResolvedValue({});
    await expect(createServices(api as GestaoJson, admin).globalConfirm(ticket)).rejects.toThrow();
    expect(api).toHaveBeenCalledTimes(1);
  });
  it.each(Object.entries(directoryReads))(
    "exige leitura para emitir e reduzir %s",
    (prepare, read) => {
      const token = {
        tokenId: ticket,
        authorizationVersion: 1,
        name: "Gestão",
        revokedAt: null,
        expiresAt,
        agentIds: [agentId],
        actions: [read, prepare],
      };
      expect(ownerReadLabel(prepare)).toBeTruthy();
      expect(canRotateToken(token)).toBe(true);
      expect(validReduction(token, { agentIds: [agentId], actions: [prepare] })).toBe(false);
      expect(validReduction(token, { agentIds: [agentId], actions: [read] })).toBe(true);
      const api = vi.fn<GestaoJson>();
      const service = createServices(api as GestaoJson, admin);
      expect(() => service.globalToken("token", [prepare], [agentId], expiresAt)).toThrow();
      expect(() => service.globalToken("token", [read, prepare], [], expiresAt)).toThrow();
      expect(api).not.toHaveBeenCalled();
    },
  );
});
