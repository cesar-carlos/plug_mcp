import { describe, expect, it, vi } from "vitest";
import type { GestaoJson } from "./adapter";
import { ConsoleRequestError } from "../model";
import { createFixtureGestaoPort, createHttpGestaoPort, readPage } from "./adapter";
import { GESTAO_CONTRACT_EXAMPLES } from "./contracts";
import { availableServices } from "./services";

describe("adaptador estreito M02/M03", () => {
  it.each([
    [true, "admin", "active", "user", true],
    [false, "owner", "active", "user", false],
    [false, "admin", "active", "user", false],
    [undefined, "admin", "active", "user", false],
    [true, "admin", undefined, "user", false],
    [true, "admin", "suspended", "user", false],
    [true, "admin", "active", "client", false],
  ] as const)(
    "confere F09 com admin=%s, papel=%s, situação=%s e tipo=%s",
    async (admin, role, status, kind, enabled) => {
      const port = createHttpGestaoPort(
        async <T>() =>
          ({
            profile: "gestao",
            admin,
            capabilities: ["F09"],
            csrfToken: "fixture",
            actor: { id: "fixture", role, status, kind },
          }) as T,
      );
      const session = await port.login("management", "test@example.test", "fixture");
      expect(availableServices(session).includes("F09")).toBe(enabled);
    },
  );
  it("preserva o responsável ao receber contas adicionais e trata logout sem confirmação", async () => {
    const response = {
      ownerClientId: "owner",
      contas: [{ accountRef: "opaque", clientId: "real", active: true }],
    };
    const api = vi
      .fn<GestaoJson>()
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce({ remote: "unconfirmed" });
    const port = createHttpGestaoPort(api as GestaoJson);
    expect(await port.authenticateAdditionalAccount("test@fixture.test", "test")).toBeUndefined();
    expect(await port.listAccounts()).toMatchObject([
      { accountRef: "owner", role: "owner" },
      { accountRef: "opaque", role: "additional", clientId: "real", status: "active" },
    ]);
    expect(await port.logout("management")).toMatchObject({ remoteRevoked: false });
  });
  it("reusa a mesma tentativa e não substitui o responsável", async () => {
    const port = createFixtureGestaoPort();
    const first = await port.submitRequest({
      attemptId: GESTAO_CONTRACT_EXAMPLES.pendingAttempt.attemptId,
      accountRef: "acct-sul",
      agentId: "agent-vendas",
      action: "request",
      requestId: "req-sul-vendas",
      expectedRevision: 3,
    });
    const second = await port.submitRequest({
      attemptId: GESTAO_CONTRACT_EXAMPLES.pendingAttempt.attemptId,
      accountRef: "acct-sul",
      agentId: "agent-vendas",
      action: "request",
      requestId: "req-sul-vendas",
      expectedRevision: 3,
    });
    expect(second).toEqual(first);
    const session = await port.login("client", "ana@matriz.test", "secret");
    expect(session.ownerAccount?.accountRef).toBe("acct-matriz");
    expect(session.actingAccountRef).toBe("acct-sul");
    const extra = await port.authenticateAdditionalAccount("sul@filial.test", "secret");
    expect(extra?.role).toBe("additional");
    expect(session.ownerAccount?.role).toBe("owner");
  });

  it("distingue User sem persona e mapeia serviço ausente", async () => {
    const fixture = createFixtureGestaoPort();
    const user = await fixture.login("management", "lia@gestao.test", "secret");
    expect(user.profile).toBe("management");
    expect(user.ownerAccount).toBeNull();
    const http = createHttpGestaoPort(async () => {
      throw new ConsoleRequestError("missing", "UI_FIXTURE_API_NOT_MOCKED", 503);
    });
    await expect(http.login("management", "lia@gestao.test", "secret")).rejects.toMatchObject({
      code: "GESTAO_UNAVAILABLE",
    });
  });

  it("página incompleta não vira lista vazia e GET de revisão não decide", async () => {
    const port = createFixtureGestaoPort();
    const page = await port.listClientRequests("acct-sul", {
      status: "",
      agentId: "",
      accountRef: "acct-sul",
      query: "incomplete",
    });
    expect(page.complete).toBe(false);
    expect(page.items).toEqual([]);
    const review = await port.reviewPublicLink("codigo-email");
    expect(review.status).toBe("pending");
    const inbox = await port.listInbox({
      status: "pending",
      agentId: "",
      accountRef: "",
      query: "",
    });
    expect(inbox.items[0]?.status).toBe("pending");
  });

  it("omite complete como incompleto e não copia e-mail legado para emailMasked", async () => {
    const emptyFilters = { status: "" as const, agentId: "", accountRef: "", query: "" };
    expect(readPage({ items: [] }, emptyFilters).complete).toBe(false);
    expect(readPage({ items: [], complete: true }, emptyFilters).complete).toBe(true);
    expect(readPage({ items: [], complete: false }, emptyFilters).complete).toBe(false);
    const http = createHttpGestaoPort(async <T>(url: string): Promise<T> => {
      if (url === "/api/admin/login") {
        return { csrfToken: "csrf-legacy", expiresAt: "2026-12-22T23:00:00.000Z" } as T;
      }
      return { items: [] } as T;
    });
    const session = await http.login("client", "claro@exemplo.test", "secret");
    expect(session.actor.emailMasked).toBe("");
    expect(session.actor.emailMasked).not.toBe("claro@exemplo.test");
    const page = await http.listInbox(emptyFilters);
    expect(page.complete).toBe(false);
    expect(
      readPage(
        {
          items: [{ requestId: "req-1", agentId: "agent-1", status: "pending" }],
          complete: true,
        },
        emptyFilters,
      ).items,
    ).toEqual([]);
    expect(
      readPage(
        {
          items: [
            {
              requestId: "req-1",
              accountRef: "client-hub-id",
              agentId: "agent-1",
              status: "pending",
            },
          ],
          complete: true,
        },
        emptyFilters,
      ).items,
    ).toHaveLength(1);
  });
});

it("leva o cursor e o ID da revisão até a caixa do proprietário", async () => {
  let url = "";
  const port = createHttpGestaoPort(async <T>(path: string) => {
    url = path;
    return { items: [], complete: true } as T;
  });
  const filters = {
    status: "pending" as const,
    agentId: "",
    query: "teste",
    accountRef: "",
    cursor: "2",
    requestId: "revisao",
  };
  await port.listInbox(filters);
  const params = new URL(url, "https://fixture.test").searchParams;
  expect(params.get("cursor")).toBe("2");
  expect(params.get("requestId")).toBe("revisao");
});

it("só habilita páginas intermediárias consistentes e da conta selecionada", () => {
  const request = GESTAO_CONTRACT_EXAMPLES.pendingRequest;
  const filters = { status: "" as const, query: "", agentId: "", accountRef: request.accountRef };
  const body = {
    complete: false,
    pageVerified: true,
    nextCursor: "2",
    total: 35,
    items: [request],
  };
  expect(readPage(body, filters)).toMatchObject({
    pageVerified: true,
    complete: false,
    nextCursor: "2",
    total: 35,
  });
  expect(readPage({ ...body, nextCursor: "1" }, filters).pageVerified).toBe(false);
  expect(readPage({ ...body, items: [request, request] }, filters).pageVerified).toBe(false);
  expect(readPage({ ...body, items: [{}] }, filters).pageVerified).toBe(false);
  expect(readPage(body, { ...filters, accountRef: "outra-conta" }).pageVerified).toBe(false);
});
