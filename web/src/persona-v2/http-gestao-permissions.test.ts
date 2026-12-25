import { describe, expect, it, vi } from "vitest";
import {
  httpGestaoOwnerTokenClient,
  httpGestaoPersonaEntriesClient,
} from "./http-gestao-permissions";
import type { GestaoJson } from "./gestao/adapter";
import type { GestaoTokenWriteBody } from "./gestao-permissions";

const emptyBody: GestaoTokenWriteBody = {
  name: "Operador isolado",
  expiresAt: null,
  grants: [],
};

describe("cliente HTTP T02 do isolado", () => {
  it("emite e reduz permissões de cadastro sem atribuir agentes ou preparar sem consulta", async () => {
    const api = vi.fn<GestaoJson>().mockResolvedValue({ tokenId: "fixture", bearer: "fixture" });
    const client = httpGestaoOwnerTokenClient(api as GestaoJson, undefined, true, true);
    const grant = {
      accountRef: "owner",
      revision: 1,
      newIds: false,
      agentIds: [],
      actions: ["consultar_meu_cliente", "preparar_manutencao_cliente"] as const,
    };
    const body = {
      name: "Cadastros",
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      grants: [grant],
    };
    for (const action of [
      "listar_meus_agentes",
      "preparar_manutencao_cliente",
      "listar_clientes_do_agente",
    ] as const) {
      await expect(
        client.issue({ ...body, grants: [{ ...grant, actions: [action] }] }),
      ).rejects.toThrow();
    }
    expect(api).not.toHaveBeenCalled();
    await client.issue(body);
    expect(api.mock.calls[0]?.[1]).toMatchObject({ actions: grant.actions, agentIds: [] });
    const token = {
      ...body,
      tokenId: "55555555-5555-4555-8555-555555555555",
      revokedAt: null,
      authorizationVersion: 1,
      agentIds: [],
      actions: [...grant.actions],
    };
    await client.reduceToken?.(token, { actions: ["consultar_meu_cliente"], agentIds: [] });
    expect(api.mock.calls[1]?.[1]).toMatchObject({
      actions: ["consultar_meu_cliente"],
      agentIds: [],
    });
  });
  it("reduz apenas o escopo listado na versão atual, sem emitir nem trocar o segredo", async () => {
    const tokenId = "55555555-5555-4555-8555-555555555555";
    const agentIds = ["22222222-2222-4222-8222-222222222222"];
    const actions = ["listar_meus_agentes"];
    const current = {
      tokenId,
      name: "Filiais",
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      authorizationVersion: 3,
      actions: [...actions, "listar_solicitacoes_recebidas"],
      agentIds: [...agentIds, "33333333-3333-4333-8333-333333333333"],
    };
    const api = vi.fn<GestaoJson>().mockResolvedValue(undefined);
    const client = httpGestaoOwnerTokenClient(api as GestaoJson, undefined, true);
    const isolated = httpGestaoOwnerTokenClient(api as GestaoJson);
    const selected = { actions, agentIds };
    await expect(isolated.reduceToken?.(current, selected)).rejects.toThrow();
    for (const token of [
      { ...current, tokenId: "../todos" },
      { ...current, authorizationVersion: 0 },
      { ...current, expiresAt: new Date(0).toISOString() },
      { ...current, revokedAt: current.expiresAt },
      { ...current, actions: [...actions, "preparar_decisao_de_acesso"] },
    ])
      await expect(client.reduceToken?.(token, selected)).rejects.toThrow();
    for (const scope of [
      current,
      { actions, agentIds: [] },
      { actions: [], agentIds },
      { actions: [...actions, ...actions], agentIds },
      { actions, agentIds: [tokenId] },
      { actions: ["preparar_decisao_de_acesso"], agentIds },
    ])
      await expect(client.reduceToken?.(current, scope)).rejects.toThrow();
    expect(api).not.toHaveBeenCalled();
    await client.reduceToken?.(current, selected);
    expect(api.mock.calls).toEqual([
      ["/api/gestao/tokens/" + tokenId + "/reduzir", { expectedVersion: 3, actions, agentIds }],
    ]);
  });

  it("envia seleção v1 vazia e nunca entries", async () => {
    const api = vi
      .fn<GestaoJson>()
      .mockResolvedValue({ tokenId: "token-1", bearer: "secret-once-1", authorizationVersion: 2 });
    const client = httpGestaoOwnerTokenClient(api as GestaoJson);
    const issued = await client.issue(emptyBody);
    expect(issued).toEqual({ tokenId: "token-1", secret: "secret-once-1" });
    expect(api.mock.calls[0]?.[1]).toEqual({
      name: "Operador isolado",
      expiresAt: null,
      actions: [],
      agentIds: [],
    });
    expect(JSON.stringify(api.mock.calls[0]?.[1])).not.toContain("entries");
  });

  it("lista e revoga apenas o token escolhido, sem aceitar identificadores inválidos", async () => {
    const tokenId = "55555555-5555-4555-8555-555555555555";
    const api = vi
      .fn<GestaoJson>()
      .mockResolvedValueOnce({ tokens: [{ tokenId, name: "A", expiresAt: null, revokedAt: null }] })
      .mockResolvedValueOnce(undefined);
    const client = httpGestaoOwnerTokenClient(api as GestaoJson);
    expect(await client.listOffered?.()).toEqual([]);
    expect(await client.listTokens?.()).toMatchObject([{ tokenId }]);
    await expect(client.revokeToken?.("../todos")).rejects.toThrow("inválido");
    await client.revokeToken?.(tokenId);
    expect(api.mock.calls).toEqual([
      ["/api/gestao/tokens"],
      ["/api/gestao/tokens/" + tokenId + "/revogar", {}],
    ]);
  });

  it("mantém a validade do vínculo exibido e bloqueia troca de vínculo com mesma revisão", async () => {
    const row = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      hubClientId: "22222222-2222-4222-8222-222222222222",
      version: 2,
      status: "active",
    };
    const api = vi.fn<GestaoJson>().mockResolvedValue({ contas: [row] });
    const client = httpGestaoPersonaEntriesClient(
      api as GestaoJson,
      "55555555-5555-4555-8555-555555555555",
    );
    await client.listOffered?.();
    const selection: GestaoTokenWriteBody = {
      name: "Venda",
      expiresAt: "2027-01-02T00:00:00.000Z",
      grants: [
        {
          accountRef: row.hubClientId,
          revision: row.version,
          actions: ["consultar"],
          agentIds: [],
          newIds: false,
        },
      ],
    };
    await client.issue(selection);
    for (const call of api.mock.calls.slice(2, 4)) {
      expect(call[1]).toMatchObject({
        entries: [{ accountLinkId: row.id, expiresAt: selection.expiresAt }],
      });
    }
    api.mockResolvedValueOnce({ contas: [{ ...row, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2" }] });
    await expect(client.issue(selection)).rejects.toThrow("mudou");
    expect(api.mock.calls).toHaveLength(5);
  });
  it("persona M05 envia { entries } e lista vazia é zero", async () => {
    const personaId = "55555555-5555-4555-8555-555555555555";
    const linkId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
    const api = vi
      .fn<GestaoJson>()
      .mockResolvedValueOnce({
        contas: [{ id: linkId, hubClientId: "22222222-2222-4222-8222-222222222222", version: 1 }],
      })
      .mockResolvedValueOnce({ entries: [] })
      .mockResolvedValueOnce({ entries: [] })
      .mockResolvedValueOnce({
        contas: [{ id: linkId, hubClientId: "22222222-2222-4222-8222-222222222222", version: 1 }],
      });
    const client = httpGestaoPersonaEntriesClient(api as GestaoJson, personaId);
    const empty = await client.issue(emptyBody);
    expect(empty.secret).toBe("");
    const calls = api.mock.calls.map(([url, body]) => ({ url, body }));
    const grant = calls.find((item) => item.url.endsWith("/grants"));
    const consent = calls.find((item) => item.url.endsWith("/consentimento"));
    expect(grant?.body).toEqual(
      expect.objectContaining({
        originator: expect.objectContaining({ personaId, kind: "persona_token" }) as unknown,
        entries: [],
      }),
    );
    expect(consent?.body).toEqual(expect.objectContaining({ entries: [] }));
    const offered = await client.listOffered?.();
    expect(offered).toEqual([
      expect.objectContaining({
        grantId: linkId,
        accountRef: "22222222-2222-4222-8222-222222222222",
      }),
    ]);
  });
});
