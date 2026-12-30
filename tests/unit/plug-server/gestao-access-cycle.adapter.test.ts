import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { HubGestaoAccessCycleAdapter } from "../../../src/infrastructure/plug-server/gestao-access-cycle.adapter.js";

const requestId = randomUUID();
const attemptId = randomUUID();
const clientId = randomUUID();
const otherClientId = randomUUID();
const agentId = randomUUID();

describe("adaptador H02 sobre REST existente do hub", () => {
  it("preserva os cinco conjuntos e não chama /management", async () => {
    const paths: string[] = [];
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "client-jwt",
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        paths.push(`${url.pathname}${url.search}`);
        return new Response(
          JSON.stringify({
            requested: ["a"],
            alreadyApproved: ["b"],
            newRequests: ["a"],
            reopened: [],
            debounced: ["c"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    const sets = await adapter.requestAccess(randomUUID(), ["a", "b", "c"]);
    expect(sets.requested).toEqual(["a"]);
    expect(sets.alreadyApproved).toEqual(["b"]);
    expect(sets.newRequests).toEqual(["a"]);
    expect(sets.reopened).toEqual([]);
    expect(sets.debounced).toEqual(["c"]);
    expect(paths.join(" ")).not.toContain("/management/");
    expect(paths[0]).toBe("/api/v1/client/me/agents");
  });

  it.each([
    [503, "{}"],
    [200, "{}"],
    [
      200,
      JSON.stringify({
        requested: ["other"],
        alreadyApproved: [],
        newRequests: [],
        reopened: [],
        debounced: [],
      }),
    ],
  ] as const)("não confirma pedido sem prova para o agente (%i)", async (status, body) => {
    let calls = 0;
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "client-jwt",
      fetchImpl: async () => {
        calls++;
        return new Response(body, { status });
      },
    });
    await expect(adapter.requestAccess(clientId, [agentId])).rejects.toMatchObject({
      code: "GESTAO_OUTCOME_UNKNOWN",
      retry: false,
    });
    expect(calls).toBe(1);
  });

  it("GET de revisão não faz POST e recusa HTML (H057)", async () => {
    const methods: string[] = [];
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "jwt",
      fetchImpl: async (input, init) => {
        methods.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
        return new Response("<html>review</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      },
    });
    const view = await adapter.readPublicReview("token-1");
    expect(view).toBeNull();
    expect(methods).toEqual(["GET /api/v1/client-access/review"]);
  });

  it("readPair filtra pelo clientId resolvido, não pelo accountRef", async () => {
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "client-jwt",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            requests: [
              { id: requestId, agentId, clientId: otherClientId, status: "pending", revision: 1 },
              { id: randomUUID(), agentId, clientId, status: "pending", revision: 2 },
            ],
            total: 2,
            count: 2,
            page: 1,
            pageSize: 20,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    });
    const pair = await adapter.readPair({ clientId, agentId, viewer: "client" });
    expect(pair?.clientId).toBe(clientId);
    expect(pair?.revision).toBe(2);
  });

  it("decide envia attemptId e expectedRevision; POST vazio é recusa", async () => {
    const bodies: unknown[] = [];
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "owner-jwt",
      viewerToken: () => "owner-jwt",
      fetchImpl: async (input, init) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        expect(new URL(String(input)).pathname).not.toContain("/management/");
        return new Response(JSON.stringify({ approved: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    const first = await adapter.decide({
      attemptId,
      requestId,
      expectedRevision: 3,
      action: "approve",
      actorUserId: randomUUID(),
      publicRef: requestId,
    });
    expect(first.estado).toBe("approved");
    expect(bodies[0]).toEqual({
      attemptId,
      expectedRevision: 3,
      publicRef: requestId,
    });
    const replay = await adapter.decide({
      attemptId,
      requestId,
      expectedRevision: 3,
      action: "approve",
      actorUserId: randomUUID(),
      publicRef: requestId,
    });
    expect(replay.estado).toBe("lost_response");
    expect(bodies).toHaveLength(1);
    const conferir = await adapter.readAttempt(attemptId);
    expect(conferir?.estado).toBe("lost_response");
    expect(conferir?.attemptId).toBe(attemptId);
  });

  it("falha não-409 do REST legado é unknown, não forbidden nem lost_response", async () => {
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "owner-jwt",
      viewerToken: () => "owner-jwt",
      fetchImpl: async () => new Response("{}", { status: 503 }),
    });
    const unknown = await adapter.decide({
      attemptId: randomUUID(),
      requestId,
      expectedRevision: 1,
      action: "reject",
      actorUserId: randomUUID(),
    });
    expect(unknown.estado).toBe("unknown");
    expect(unknown.nextAction).toBe("conferir");
    const publicUnknown = await adapter.approveByPublicToken("token-1", randomUUID(), {
      expectedRevision: 1,
    });
    expect(publicUnknown.estado).toBe("unknown");
    expect(publicUnknown.estado).not.toBe("forbidden");
    expect(publicUnknown.estado).not.toBe("lost_response");
  });

  it("GET após unknown 503 conserva o desfecho; lost_response ≠ unknown ≠ forbidden", async () => {
    const unknownAttempt = randomUUID();
    const forbiddenAttempt = randomUUID();
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "owner-jwt",
      viewerToken: () => "owner-jwt",
      fetchImpl: async (input) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("/reject")) {
          return new Response("{}", { status: 503 });
        }
        return new Response("{}", { status: 403 });
      },
    });
    const unknown = await adapter.decide({
      attemptId: unknownAttempt,
      requestId,
      expectedRevision: 1,
      action: "reject",
      actorUserId: randomUUID(),
    });
    expect(unknown.estado).toBe("unknown");
    const conferirUnknown = await adapter.readAttempt(unknownAttempt);
    expect(conferirUnknown?.estado).toBe("unknown");
    expect(conferirUnknown?.estado).not.toBe("lost_response");
    expect(conferirUnknown?.estado).not.toBe("forbidden");
    const forbidden = await adapter.approveByPublicToken("token-1", forbiddenAttempt, {
      expectedRevision: 1,
    });
    expect(forbidden.estado).toBe("forbidden");
    const conferirForbidden = await adapter.readAttempt(forbiddenAttempt);
    expect(conferirForbidden?.estado).toBe("forbidden");
    expect(conferirForbidden?.estado).not.toBe("lost_response");
    expect(conferirForbidden?.estado).not.toBe("unknown");
  });

  it("POST replay após unknown 503 conserva unknown; lost_response só após efeito", async () => {
    let posts = 0;
    const unknownAttempt = randomUUID();
    const effectAttempt = randomUUID();
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "owner-jwt",
      viewerToken: () => "owner-jwt",
      fetchImpl: async (input) => {
        const path = new URL(String(input)).pathname;
        posts += 1;
        if (path.endsWith("/reject")) {
          return new Response("{}", { status: 503 });
        }
        return new Response(JSON.stringify({ approved: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    const unknownDecision = {
      attemptId: unknownAttempt,
      requestId,
      expectedRevision: 1,
      action: "reject" as const,
      actorUserId: randomUUID(),
    };
    expect((await adapter.decide(unknownDecision)).estado).toBe("unknown");
    const replayUnknown = await adapter.decide(unknownDecision);
    expect(replayUnknown.estado).toBe("unknown");
    expect(replayUnknown.estado).not.toBe("lost_response");
    expect((await adapter.readAttempt(unknownAttempt))?.estado).toBe("unknown");
    expect(posts).toBe(1);
    const effectDecision = {
      attemptId: effectAttempt,
      requestId,
      expectedRevision: 1,
      action: "approve" as const,
      actorUserId: randomUUID(),
    };
    expect((await adapter.decide(effectDecision)).estado).toBe("approved");
    const replayEffect = await adapter.decide(effectDecision);
    expect(replayEffect.estado).toBe("lost_response");
    expect((await adapter.readAttempt(effectAttempt))?.estado).toBe("lost_response");
    expect(posts).toBe(2);
  });

  it("linha sem clientId não casa o par (M02)", async () => {
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "client-jwt",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            requests: [
              { id: requestId, agentId, status: "pending", revision: 1 },
              { id: randomUUID(), agentId, clientId: "", status: "pending", revision: 2 },
            ],
            total: 2,
            page: 1,
            pageSize: 20,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    });
    await expect(adapter.readPair({ clientId, agentId, viewer: "client" })).rejects.toMatchObject({
      code: "GESTAO_UNAVAILABLE",
    });
    const page = await adapter.listClientRequests({ clientId, filters: { pageSize: 20 } });
    expect(page.items).toHaveLength(0);
    expect(page.pageVerified).toBe(false);
  });

  it("recorte I02: pageSize do pin é no máximo 100 (T02 pede 1000 em memória)", async () => {
    let requested = "";
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "owner-jwt",
      viewerToken: () => "owner-jwt",
      fetchImpl: async (input) => {
        requested = String(input);
        return new Response(JSON.stringify({ requests: [], total: 0, page: 1, pageSize: 100 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.listOwnerRequests({
      ownerUserId: randomUUID(),
      filters: { pageSize: 1000 },
    });
    expect(new URL(requested).searchParams.get("pageSize")).toBe("100");
    expect(requested).not.toContain("/management/");
  });

  it("H059 403 continua forbidden; corpo leva attemptId sem persistir no link", async () => {
    const bodies: unknown[] = [];
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "jwt",
      fetchImpl: async (_input, init) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response("{}", { status: 403 });
      },
    });
    const forbidden = await adapter.rejectByPublicToken("token-2", randomUUID(), {
      expectedRevision: 4,
      publicRef: requestId,
    });
    expect(forbidden.estado).toBe("forbidden");
    const posted = bodies[0] as Record<string, unknown>;
    expect(posted.token).toBe("token-2");
    expect(typeof posted.attemptId).toBe("string");
    expect(posted.expectedRevision).toBe(4);
    expect(posted.publicRef).toBe(requestId);
  });

  it("H059 e H060 sem revisão não enviam decisão", async () => {
    let calls = 0;
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "jwt",
      fetchImpl: async () => {
        calls++;
        return new Response("{}");
      },
    });
    expect((await adapter.approveByPublicToken("a", randomUUID())).estado).toBe("conflict");
    expect(
      (await adapter.rejectByPublicToken("b", randomUUID(), { expectedRevision: 0 })).estado,
    ).toBe("conflict");
    expect(calls).toBe(0);
  });

  it("H059 409 é conflict", async () => {
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "jwt",
      fetchImpl: async () => new Response("{}", { status: 409 }),
    });
    const conflicted = await adapter.approveByPublicToken("token-3", randomUUID(), {
      expectedRevision: 1,
    });
    expect(conflicted.estado).toBe("conflict");
    expect(conflicted.nextAction).toBe("conferir");
  });
});

it("isola a autorização de contas concorrentes e o comprovante por sessão", async () => {
  const seen: string[] = [];
  const adapter = new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.fixture.test",
    accessToken: () => "unexpected",
    fetchImpl: async (_url, init) => {
      seen.push(new Headers(init?.headers).get("authorization") ?? "");
      if (init?.method === "GET")
        return Response.json({ agents: [], count: 0, total: 0, page: 1, pageSize: 50 });
      return Response.json({ approved: true });
    },
  });
  const a = adapter.forAccessToken("one");
  const b = adapter.forAccessToken("two");
  const attemptId = randomUUID();
  await a.decide({
    attemptId,
    requestId: randomUUID(),
    action: "approve",
    expectedRevision: 1,
    actorUserId: randomUUID(),
  });
  expect(await b.readAttempt(attemptId)).toBeNull();
  expect((await adapter.forAccessToken("one").readAttempt(attemptId))?.estado).toBe("approved");
  await b.listAgents({ clientId: randomUUID() });
  expect(seen).toEqual(["Bearer one", "Bearer two"]);
});

it("lista todas as páginas do cliente, mantém o nome do Hub e descarta dados privados", async () => {
  const pages: number[] = [];
  const adapter = new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.fixture.test",
    accessToken: () => "jwt",
    fetchImpl: async (url) => {
      const page = Number(new URL(String(url)).searchParams.get("page"));
      pages.push(page);
      const agents = Array.from({ length: page === 1 ? 50 : 1 }, (_, index) => ({
        agentId: randomUUID(),
        name: "Vendas " + page + "-" + index,
        email: "private@example.test",
        status: "active",
        isHubConnected: true,
      }));
      return Response.json({ page, pageSize: 50, count: agents.length, total: 51, agents });
    },
  });
  const agents = await adapter.listAgents({ clientId });
  expect(pages).toEqual([1, 2]);
  expect(agents).toHaveLength(51);
  expect(agents[50]).toMatchObject({ displayName: "Vendas 2-0", connectedObserved: true });
  expect(JSON.stringify(agents)).not.toContain("private@example.test");
});
it("recusa listagem truncada e resposta excessiva antes de supor ausência de pedido", async () => {
  const adapter = new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.fixture.test",
    accessToken: () => "jwt",
    fetchImpl: async (url) =>
      String(url).includes("requests")
        ? new Response("a".repeat(1024 * 1024 + 1))
        : Response.json({ page: 1, pageSize: 50, total: 1, count: 0, agents: [] }),
  });
  await expect(adapter.listAgents({ clientId })).rejects.toMatchObject({
    code: "GESTAO_UNAVAILABLE",
  });
  await expect(adapter.readPair({ agentId, clientId, viewer: "client" })).rejects.toMatchObject({
    code: "GESTAO_UNAVAILABLE",
  });
});

it("revalida o pedido do proprietário por ID e recusa páginas truncadas", async () => {
  const urls: URL[] = [];
  const adapter = new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.fixture.test",
    accessToken: () => "fixture",
    fetchImpl: async (input) => {
      urls.push(new URL(String(input)));
      return Response.json({
        requests: [],
        count: 0,
        total: urls.length === 1 ? 0 : 3,
        page: 1,
        pageSize: 1,
      });
    },
  });
  const filters = { requestId, pageSize: 1 };
  await adapter.listOwnerRequests({ ownerUserId: otherClientId, filters });
  expect(urls[0]?.searchParams.get("requestId")).toBe(requestId);
  await expect(
    adapter.listOwnerRequests({ ownerUserId: otherClientId, filters: { pageSize: 1 } }),
  ).rejects.toMatchObject({ code: "GESTAO_UNAVAILABLE" });
});
it("separa aprovação, vínculo e reabertura autorizada pelo Hub", async () => {
  const adapter = new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.fixture.test",
    accessToken: () => "fixture",
    fetchImpl: async () =>
      Response.json({
        requests: [
          {
            id: requestId,
            revision: 4,
            clientId,
            agentId,
            status: "approved",
            hasAccess: false,
            canReopen: true,
          },
        ],
        page: 1,
        total: 1,
        count: 1,
        pageSize: 30,
      }),
  });
  const page = await adapter.listClientRequests({ clientId, filters: {} });
  expect(page.items[0]).toMatchObject({ currentAccess: false, canReopen: true });
});

it("distingue o primeiro pedido e o reenvio da revisão vista pelo cliente", async () => {
  const calls: { path: string; body: unknown }[] = [];
  const adapter = new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.fixture.test",
    accessToken: () => "fixture",
    fetchImpl: async (input, init) => {
      calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
      return Response.json({
        requested: [agentId],
        newRequests: [],
        alreadyApproved: [],
        debounced: [],
        reopened: [],
      });
    },
  });
  await adapter.requestAccess(clientId, [agentId]);
  await adapter.requestAccess(clientId, [agentId], {
    requestId,
    action: "resend",
    expectedRevision: 4,
    expectedStatus: "pending",
  });
  expect(calls).toEqual([
    { path: "/api/v1/client/me/agents", body: { agentIds: [agentId], firstOnly: true } },
    {
      path: "/api/v1/client/me/agent-access-requests/" + requestId + "/retry",
      body: { agentId, expectedRevision: 4, expectedStatus: "pending", action: "resend" },
    },
  ]);
});

it.each([
  [400, "GESTAO_VALIDATION"],
  [404, "GESTAO_VALIDATION"],
  [403, "GESTAO_FORBIDDEN"],
  [409, "GESTAO_VERSION_CONFLICT"],
  [429, "GESTAO_LIMIT_EXCEEDED"],
] as const)("recusa HTTP %s sem reenviar nem copiar a resposta", async (status, code) => {
  let calls = 0;
  const adapter = new HubGestaoAccessCycleAdapter({
    hubOrigin: "https://hub.fixture.test",
    accessToken: () => "fixture",
    fetchImpl: async () => {
      calls++;
      return Response.json({ message: "interno" }, { status });
    },
  });
  await expect(adapter.requestAccess(clientId, [agentId])).rejects.toMatchObject({
    code,
    retry: false,
    message: expect.not.stringContaining("interno"),
  });
  expect(calls).toBe(1);
});

it("não presume ausência nem escolhe uma revisão de retorno ambíguo antes de escrever", async () => {
  const row = { id: requestId, agentId, clientId, status: "pending", revision: 2 };
  for (const envelope of [
    { requests: [{ ...row, agentId: randomUUID() }], total: 1 },
    { requests: [row], total: 2 },
    { requests: [row, { ...row, revision: 3 }], total: 2 },
    { requests: [row], total: 1, count: 0 },
  ]) {
    const adapter = new HubGestaoAccessCycleAdapter({
      hubOrigin: "https://hub.fixture.test",
      accessToken: () => "fixture",
      fetchImpl: async () => Response.json({ page: 1, pageSize: 20, ...envelope }),
    });
    await expect(adapter.readPair({ clientId, agentId, viewer: "client" })).rejects.toMatchObject({
      code: "GESTAO_UNAVAILABLE",
    });
  }
});
