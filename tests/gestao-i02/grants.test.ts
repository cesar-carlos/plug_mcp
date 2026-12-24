import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { HubManagementGrants } from "../../src/infrastructure/plug-server/gestao-grants.adapter.js";
import { spawnGestaoI02Hub } from "../helpers/gestao-i02/spawn-hub.js";
import { loadGestaoI02HubFixture } from "../helpers/gestao-i02/app.js";

it("H03 comprova emissão, projeção, filtragem por agente e revogação no hub", async () => {
  const hub = await spawnGestaoI02Hub(true);
  try {
    const fixture = await loadGestaoI02HubFixture(hub.origin);
    const api = new HubManagementGrants(hub.origin, "https://mcp.fixture.test");
    const access = fixture.agentOwner.accessToken;
    const intent = {
      attemptId: randomUUID(),
      profile: "owner" as const,
      personaId: null,
      agentIds: [fixture.vendasOwnedId],
      actions: ["consultar" as const],
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      bindingRevision: 1,
    };
    const receipt = await api.issue(access, null, intent);
    const session = { ...receipt, personaId: null };
    const listed = await api.list(access, "owner");
    expect(listed.some((row) => row.grantId === receipt.grantId)).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(receipt.proof);
    expect((await api.agents(session)).map((item) => item.agentId)).toEqual([
      fixture.vendasOwnedId,
    ]);
    expect(await api.requests(session)).toEqual([]);
    await expect(api.agents({ ...session, proof: access })).rejects.toMatchObject({
      httpStatus: 403,
    });
    await expect(
      api.agents({ ...session, grant: { ...session.grant, actions: [] } }),
    ).rejects.toMatchObject({ httpStatus: 403 });
    await expect(
      new HubManagementGrants(hub.origin, "https://wrong.fixture.test").agents(session),
    ).rejects.toMatchObject({ httpStatus: 403 });
    await api.revoke(access, "owner", receipt.grantId);
    await expect(api.agents(session)).rejects.toMatchObject({ httpStatus: 403 });
  } finally {
    await hub.close();
  }
});

it("H03 pedido por conta e agente usa tentativa única, sem delegar a decisão", async () => {
  const hub = await spawnGestaoI02Hub(true);
  try {
    const fixture = await loadGestaoI02HubFixture(hub.origin);
    const api = new HubManagementGrants(hub.origin, "https://mcp.fixture.test");
    const { clientId, accessToken } = fixture.filialSul;
    const personaId = randomUUID();
    const agentId = fixture.vendasOwnedId;
    const receipt = await api.issue(accessToken, clientId, {
      attemptId: randomUUID(),
      profile: "client",
      personaId,
      agentIds: [agentId],
      actions: ["consultar", "primeiro_pedido_selecionados"],
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      bindingRevision: 1,
    });
    const ctx = { ...receipt, personaId };
    const intent = {
      attemptId: randomUUID(),
      action: "primeiro_pedido_selecionados" as const,
      agentId,
    };
    await expect(
      api.submitRequest(ctx, { ...intent, agentId: randomUUID() }),
    ).rejects.toMatchObject({ httpStatus: 403 });
    await expect(
      api.submitRequest({ ...ctx, personaId: randomUUID() }, intent),
    ).rejects.toMatchObject({ httpStatus: 403 });
    await expect(api.submitRequest(ctx, intent)).resolves.toMatchObject({
      estado: "pending",
      replayed: false,
    });
    await expect(api.submitRequest(ctx, intent)).resolves.toMatchObject({
      estado: "lost_response",
      replayed: true,
    });
    expect(await api.requests(ctx)).toHaveLength(1);
    await api.revoke(accessToken, "client", receipt.grantId);
    await expect(
      api.submitRequest(ctx, { ...intent, attemptId: randomUUID() }),
    ).rejects.toMatchObject({ httpStatus: 403 });
  } finally {
    await hub.close();
  }
});
