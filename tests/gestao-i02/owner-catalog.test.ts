import { expect, it } from "vitest";
import { GestaoOwnerReads } from "../../src/infrastructure/plug-server/gestao-owner-reads.js";

it("H011 e H023 exigem proprietário e alvo corretos e removem dados privados do detalhe", async () => {
  const id = "22222222-2222-4222-8222-222222222222";
  const other = "33333333-3333-4333-8333-333333333333";
  const dates = { createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z" };
  const client = { id, name: "Matriz", status: "pending" };
  const agent = { agentId: id, name: "Vendas", status: "inactive", profileVersion: 2, ...dates };
  const reader = new GestaoOwnerReads("https://hub.test", (input, init) => {
    const url = new URL(String(input));
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture");
    if (url.pathname.includes("/me/clients/"))
      return Promise.resolve(
        Response.json({ client: { ...client, userId: "owner", role: "client", email: "privado" } }),
      );
    if (url.pathname.endsWith("/me/agents"))
      return Promise.resolve(
        Response.json({ agents: [{ agentId: id }], page: 1, pageSize: 50, count: 1, total: 1 }),
      );
    expect(url.pathname + url.search).toBe("/api/v1/agents/catalog/" + id + "?scope=personal");
    return Promise.resolve(
      Response.json({ agent: { ...agent, document: "privado", notes: "privado" } }),
    );
  });
  expect(await reader.clientDetail("fixture", "owner", id)).toEqual(client);
  expect(await reader.agentDetail("fixture", id)).toEqual(agent);
  await expect(reader.agentDetail("fixture", other)).rejects.toMatchObject({
    code: "AUTHORIZATION_DENIED",
  });
  await expect(reader.clientDetail("fixture", "owner", other)).rejects.toMatchObject({
    code: "AUTHORIZATION_DENIED",
  });
  await expect(reader.clientDetail("fixture", "admin", id)).rejects.toMatchObject({
    code: "AUTHORIZATION_DENIED",
  });
});

it("filtra catálogo amplo antes da busca pessoal, total e paginação mesmo com credencial Admin", async () => {
  const own = "22222222-2222-4222-8222-222222222222";
  const other = "33333333-3333-4333-8333-333333333333";
  const calls: string[] = [];
  const reader = new GestaoOwnerReads("https://hub.test", (input, init) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-only");
    const rows = url.pathname.endsWith("/me/agents") ? [own] : [other, own];
    if (rows.length === 2) expect(url.searchParams.get("scope")).toBe("personal");
    return Promise.resolve(
      Response.json({
        agents: rows.map((agentId) => ({
          agentId,
          name: "Vendas",
          status: "active",
          document: "sentinela",
        })),
        page: 1,
        pageSize: 50,
        count: rows.length,
        total: rows.length,
      }),
    );
  });
  expect(await reader.catalog("test-only", { pageSize: "1", search: "vendas" })).toEqual({
    items: [
      { agentId: own, name: "Vendas", status: "active", connectionObservedOnThisInstance: true },
    ],
    page: 1,
    pageSize: 1,
    scope: "personal",
    count: 1,
    total: 1,
  });
  expect(await reader.catalog("test-only", { pageSize: "1", page: "2" })).toMatchObject({
    items: [],
    total: 1,
  });
  await expect(reader.catalog("test-only", { scope: "global" })).rejects.toMatchObject({
    code: "INVALID_PLAN",
  });
  expect(calls).toEqual([
    "/api/v1/me/agents",
    "/api/v1/agents/catalog",
    "/api/v1/agents",
    "/api/v1/me/agents",
    "/api/v1/agents/catalog",
  ]);
});
