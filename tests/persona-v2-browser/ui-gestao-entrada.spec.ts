import { expect, test, type Page, type Route } from "@playwright/test";

const expiresAt = (): string => new Date(Date.now() + 3600000).toISOString();

async function mockApis(
  page: Page,
  ownerReadOnly = false,
  admin = false,
): Promise<{ posts: string[]; inboxGets: { count: number } }> {
  const posts: string[] = [];
  const inboxGets = { count: 0 };
  await page.route("**/api/**", async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    if (method !== "GET") {
      posts.push(`${method} ${path}`);
    }
    if (path === "/api/gestao/pedidos" && method === "GET") {
      inboxGets.count += 1;
    }
    if (path === "/api/gestao/disponibilidade") {
      await route.fulfill({ json: { available: true, ownerTokens: ownerReadOnly, ownerReadOnly } });
      return;
    }
    if (path === "/api/admin/login") {
      await route.fulfill({
        json: { csrfToken: "csrf-client", expiresAt: expiresAt(), profile: "client" },
      });
      return;
    }
    if (path === "/api/gestao/login") {
      await route.fulfill({
        json: {
          csrfToken: "csrf-user",
          expiresAt: expiresAt(),
          profile: "management",
          capabilities: ["F01", "F02", "F03", "F04", ...(admin ? ["F09"] : [])],
          admin,
          actor: {
            kind: "user",
            id: "user-owner",
            displayName: "Lia User",
            emailMasked: "l***@gestao.test",
            status: "active",
            role: admin ? "admin" : "owner",
          },
        },
      });
      return;
    }
    if (path === "/api/admin/personas") {
      await route.fulfill({ json: { personas: [] } });
      return;
    }
    if (path === "/api/admin/contas") {
      await route.fulfill({
        json: {
          contas: [
            {
              accountRef: "acct-matriz",
              displayName: "Matriz",
              role: "owner",
              status: "active",
            },
            {
              accountRef: "acct-sul",
              displayName: "Filial Sul",
              role: "additional",
              status: "active",
            },
          ],
        },
      });
      return;
    }
    if (path.endsWith("/agentes")) {
      await route.fulfill({
        json: {
          agentes: [
            {
              agentId: "agent-vendas",
              displayName: "Vendas",
              catalogActive: true,
              accessStatus: "pending",
              connectedObserved: true,
            },
          ],
        },
      });
      return;
    }
    if (path.endsWith("/pedidos") && method === "GET" && path.includes("/contas/")) {
      await route.fulfill({
        json: {
          items:
            url.searchParams.get("q") === "incomplete"
              ? []
              : [
                  {
                    requestId: "req-sul-vendas",
                    publicRoundRef: "round-1",
                    revision: 3,
                    accountRef: "acct-sul",
                    accountName: "Filial Sul",
                    agentId: "agent-vendas",
                    agentName: "Vendas",
                    status: "pending",
                    deadlineAt: expiresAt(),
                    resendAfter: null,
                    currentAccess: false,
                    outcome: null,
                  },
                ],
          complete: url.searchParams.get("q") !== "incomplete",
          nextCursor: url.searchParams.get("q") === "incomplete" ? "next" : null,
        },
      });
      return;
    }
    if (path === "/api/gestao/pedidos") {
      await route.fulfill({
        json: {
          items: [
            {
              requestId: "req-sul-vendas",
              publicRoundRef: "round-1",
              revision: 3,
              accountRef: "acct-sul",
              accountName: "Filial Sul",
              agentId: "agent-vendas",
              agentName: "Vendas",
              status: "pending",
              deadlineAt: expiresAt(),
              resendAfter: null,
              currentAccess: false,
              outcome: null,
            },
          ],
          complete: true,
          nextCursor: null,
        },
      });
      return;
    }
    if (path === "/api/gestao/revisao-acesso" && method === "GET") {
      await route.fulfill({
        json: {
          handle: "handle-review-1",
          roundRef: "round-1",
          revision: 3,
          accountName: "Filial Sul",
          agentName: "Vendas",
          status: "pending",
          deadlineAt: expiresAt(),
          ownerMustAuthenticate: true,
        },
      });
      return;
    }
    if (path.includes("/decisao") || path.endsWith("/revisao-acesso/decisao")) {
      await route.fulfill({
        json: {
          attemptId: "attempt-ok",
          status: "confirmed",
          nextAction: "none",
        },
      });
      return;
    }
    if (path.endsWith("/logout")) {
      await route.fulfill({ json: {} });
      return;
    }
    await route.fulfill({ json: {} });
  });
  return { posts, inboxGets };
}

async function fillLogin(page: Page, profile: "Cliente" | "Gestão do servidor"): Promise<void> {
  await page.getByRole("radio", { name: new RegExp(profile) }).check();
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

async function login(page: Page, profile: "Cliente" | "Gestão do servidor"): Promise<void> {
  await page.goto("/app");
  await fillLogin(page, profile);
}

test("proprietário reduz leituras sem ampliar escopo ou repetir uma confirmação perdida", async ({
  page,
}) => {
  await mockApis(page, true);
  const tokenId = "55555555-5555-4555-8555-555555555555";
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";
  const posts: unknown[] = [];
  const agents = [first, second].map((agentId, i) => ({
    agentId,
    name: i === 0 ? "Matriz" : "Sul",
    status: "active",
  }));
  await page.route("**/api/gestao/catalogo?*", (route) =>
    route.fulfill({ json: { scope: "personal", page: 1, total: 2, items: agents } }),
  );
  const token = {
    tokenId,
    name: "Regional",
    revokedAt: null,
    expiresAt: expiresAt(),
    authorizationVersion: 2,
    actions: ["listar_meus_agentes", "listar_solicitacoes_recebidas"],
    agentIds: [first, second],
  };
  await page.route("**/api/gestao/tokens", (route) => route.fulfill({ json: { tokens: [token] } }));
  await page.route("**/api/gestao/tokens/" + tokenId + "/reduzir", async (route) => {
    posts.push(route.request().postDataJSON());
    token.authorizationVersion++;
    if (posts.length === 1) {
      token.agentIds = [first];
      await route.abort();
    } else {
      token.actions = ["listar_meus_agentes"];
      await route.fulfill({ status: 204 });
    }
  });
  await login(page, "Gestão do servidor");
  await page.getByRole("link", { name: "Tokens e conexões" }).click();
  await expect(page.getByRole("checkbox", { name: /Autorizar /u })).toBeVisible();
  await page.getByRole("tab", { name: "Tokens cadastrados" }).click();
  const list = page.locator("#access-token-list");
  const edit = list.getByRole("button", { name: "Reduzir permissões" });
  const save = list.getByRole("button", { name: "Confirmar redução" });
  await edit.click();
  await expect(save).toBeDisabled();
  await list.getByRole("checkbox", { name: /Matriz/u }).uncheck();
  await list.getByRole("checkbox", { name: /Sul/u }).uncheck();
  await expect(save).toBeDisabled();
  await list.getByRole("button", { name: "Cancelar" }).click();
  await edit.click();
  await list.getByRole("checkbox", { name: /Sul/u }).uncheck();
  await save.click();
  await expect(list.getByRole("alert")).toContainText("Atualize a lista");
  await expect(edit).toHaveCount(0);
  await list.getByRole("button", { name: "Atualizar lista" }).click();
  await edit.click();
  await expect(list.getByRole("checkbox", { name: /Sul/u })).toHaveCount(0);
  await list.getByRole("checkbox", { name: "Listar solicitações recebidas" }).uncheck();
  await save.click();
  await expect(list.getByText("Agentes autorizados (1)")).toBeVisible();
  await expect(edit).toHaveCount(0);
  expect(posts).toEqual([
    {
      expectedVersion: 2,
      actions: ["listar_meus_agentes", "listar_solicitacoes_recebidas"],
      agentIds: [first],
    },
    { expectedVersion: 3, actions: ["listar_meus_agentes"], agentIds: [first] },
  ]);
});

test("gestão confere cadastro e perfil e emite apenas leitura para agentes selecionados", async ({
  page,
}) => {
  await mockApis(page, true);
  const id = "22222222-2222-4222-8222-222222222222";
  const client = { id, name: "Matriz", status: "pending" };
  const agent = {
    agentId: id,
    name: "Vendas",
    status: "active",
    profileVersion: 4,
    createdAt: expiresAt(),
    updatedAt: expiresAt(),
  };
  await page.route("**/api/gestao/clientes", (route) =>
    route.fulfill({ json: { clients: [client] } }),
  );
  await page.route("**/api/gestao/clientes/" + id, (route) =>
    route.fulfill({ json: { client: { ...client, status: "active" } } }),
  );
  await page.route("**/api/gestao/catalogo?*", (route) =>
    route.fulfill({ json: { scope: "personal", page: 1, pageSize: 20, total: 1, items: [agent] } }),
  );
  await page.route("**/api/gestao/catalogo/" + id, (route) => route.fulfill({ json: { agent } }));
  let revokedAt: string | null = null;
  await page.route("**/api/gestao/tokens", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          json: {
            tokens: [
              {
                tokenId: id,
                name: "Leitura",
                expiresAt: expiresAt(),
                revokedAt,
                actions: ["listar_solicitacoes_recebidas"],
                agentIds: [id],
              },
            ],
          },
        })
      : revokedAt
        ? route.fulfill({
            status: 403,
            json: { error: { code: "AUTHORIZATION_DENIED", message: "Acesso negado." } },
          })
        : route.fulfill({ status: 201, json: { tokenId: id, bearer: "fixture-only" } }),
  );
  await page.route("**/api/gestao/tokens/" + id + "/revogar", async (route) => {
    revokedAt = new Date().toISOString();
    await route.fulfill({ status: 204 });
  });
  await login(page, "Gestão do servidor");
  await page.getByRole("link", { name: "Meu perfil" }).click();
  await page.getByRole("button", { name: "Listar clientes" }).click();
  await page.getByLabel("Estado do cadastro").selectOption("pending");
  await page.getByRole("button", { name: "Atualizar cadastro de Matriz" }).click();
  await expect(page.getByText("0 de 1 clientes")).toBeVisible();
  await page.getByLabel("Estado do agente").selectOption("active");
  await page.getByRole("button", { name: "Buscar agentes" }).click();
  await page.getByRole("button", { name: "Detalhes do agente" }).click();
  await expect(page.getByText("Versão do perfil 4")).toBeVisible();
  await page.getByRole("link", { name: "Tokens e conexões" }).click();
  await expect(page.getByRole("tab", { name: /ChatGPT/u })).toHaveCount(0);
  await page.getByRole("tab", { name: "Conexões e delegação" }).click();
  await expect(
    page.getByRole("heading", { name: "OAuth administrativo indisponível" }),
  ).toBeVisible();
  await expect(page.getByLabel("Endereço MCP da gestão")).toHaveValue(/\/mcp\/gestao$/);
  await expect(page.getByRole("button", { name: "Atualizar conexões" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Novo token" }).click();
  await expect(page.getByText("Rotacionar")).toHaveCount(0);
  await page.getByRole("checkbox", { name: /Autorizar /u }).check();
  await expect(page.getByText("Preparar decisão")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Listar meus agentes" })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Vendas/u })).not.toBeChecked();
  const issue = page.getByRole("button", { name: "Emitir token de gestão" });
  await expect(issue).toBeDisabled();
  await page.getByRole("checkbox", { name: "Listar solicitações recebidas" }).check();
  await page.getByRole("checkbox", { name: /Vendas/u }).check();
  await page.getByLabel("Nome do token").fill("Leitura");
  const send = page.waitForRequest(
    (req) => req.url().endsWith("/api/gestao/tokens") && req.method() === "POST",
  );
  await issue.click();
  const body: unknown = (await send).postDataJSON();
  expect(body).toMatchObject({
    actions: ["listar_solicitacoes_recebidas"],
    agentIds: [id],
    name: "Leitura",
    attemptId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
    expiresAt: expect.any(String),
  });
  await expect(page.getByRole("button", { name: "Copiar token", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Tokens cadastrados" }).click();
  await page.getByText("Agentes autorizados (1)").click();
  await expect(page.locator("#access-token-list").getByText("Vendas · " + id)).toBeVisible();
  await page.getByRole("button", { name: "Revogar token" }).click();
  expect(revokedAt).toBeNull();
  await page.getByRole("button", { name: "Confirmar revogação" }).click();
  await expect(page.getByText("Revogado", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Novo token" }).click();
  await issue.click();
  await expect(page.locator("#access-new-token [role=alert]").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Copiar token", exact: true })).toHaveCount(0);
});

test("alterna Cliente e Gestão, mostra conta adicional e oculta funções indisponíveis", async ({
  page,
}, testInfo) => {
  await mockApis(page);
  await login(page, "Cliente");
  await page.getByRole("link", { name: "Minhas contas", exact: true }).click();
  await expect(page.locator("#accounts-title")).toBeVisible();
  await page.getByRole("button", { name: "Usar Filial Sul", exact: true }).click();
  await expect(page.getByText("agindo como Filial Sul")).toBeVisible();
  await expect(page.getByText("não substitui o responsável")).toBeVisible();
  await page.getByRole("link", { name: "Agentes e solicitações", exact: true }).click();
  await expect(page.getByRole("button", { name: "Acompanhar", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Conectar base" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Solicitações", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("client-agents.png"), fullPage: true });
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await login(page, "Gestão do servidor");
  await expect(page.locator("#inbox-title")).toBeVisible();
  await expect(page.getByText("Gestão do servidor · Lia User")).toBeVisible();
  await expect(page.getByRole("link", { name: "Personas", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Tokens e conexões", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Bases", exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  await expect(page.getByRole("link", { name: "Meu perfil", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("management-mobile.png"), fullPage: true });
});

test("troca Cliente → Gestão encerra sessão e não consulta a caixa autenticada", async ({
  page,
}) => {
  const { posts, inboxGets } = await mockApis(page);
  await login(page, "Cliente");
  await expect(page.getByRole("button", { name: "Sair", exact: true })).toBeEnabled();
  await page.goto("/app#/revisao-acesso?codigo=email-code");
  await expect(page.getByRole("heading", { name: "Revisão de acesso recebida" })).toBeVisible();
  const inboxBefore = inboxGets.count;
  await page.getByRole("button", { name: "Entrar na Gestão do servidor" }).click();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  await expect(page.locator("#inbox-title")).toHaveCount(0);
  expect(inboxGets.count).toBe(inboxBefore);
  expect(posts.some((item) => item.endsWith("/logout"))).toBe(true);
});

test("página pública de e-mail não decide e exige confirmação humana", async ({ page }) => {
  const { posts } = await mockApis(page);
  await page.goto("/app#/revisao-acesso?codigo=email-code");
  await expect(page.getByRole("heading", { name: "Revisão de acesso recebida" })).toBeVisible();
  await expect(page.getByText("não aprova nem recusa")).toBeVisible();
  await expect(page.getByText("Filial Sul")).toBeVisible();
  expect(posts.filter((item) => item.includes("decisao"))).toEqual([]);
  await expect(page).not.toHaveURL(/codigo=/);
  await page.getByRole("button", { name: "Entrar na Gestão do servidor" }).click();
  await fillLogin(page, "Gestão do servidor");
  await expect(page.getByRole("heading", { name: "Revisão de acesso recebida" })).toBeVisible();
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Confirmar aprovação" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect(posts.filter((item) => item.includes("decisao"))).toEqual([]);
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  await page.getByRole("button", { name: "Aprovar pedido", exact: true }).click();
  expect(posts.some((item) => item.includes("decisao"))).toBe(true);
});

test("página incompleta não afirma ausência e descarte limpa senha adicional", async ({ page }) => {
  await mockApis(page);
  await login(page, "Cliente");
  await page.getByRole("link", { name: "Agentes e solicitações", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Buscar pedidos" });
  await search.fill("incomplete");
  await page.getByRole("button", { name: "Aplicar filtros", exact: true }).click();
  await expect(page.getByText("não significa ausência")).toBeVisible();
  await page.getByRole("link", { name: "Minhas contas", exact: true }).click();
  await page.getByLabel("Senha da conta adicional").fill("segredo-local");
  await page.getByRole("link", { name: "Agentes e solicitações", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Há alterações não salvas" })).toBeVisible();
  await page.getByRole("button", { name: "Descartar alterações", exact: true }).click();
  await page.getByRole("link", { name: "Minhas contas", exact: true }).click();
  await expect(page.getByLabel("Senha da conta adicional")).toHaveValue("");
});
const requestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const agentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
async function mockOwner(page: Page) {
  await mockApis(page, true);
  await page.route("**/api/gestao/disponibilidade", (route) =>
    route.fulfill({
      json: {
        available: true,
        ownerTokens: true,
        ownerReadOnly: true,
        ownerOAuth: true,
        ownerPrepareDecision: true,
        personaAccounts: true,
      },
    }),
  );
  await page.route("**/api/gestao/catalogo?*", (route) =>
    route.fulfill({
      json: {
        scope: "personal",
        page: 1,
        total: 1,
        items: [{ agentId, name: "Sul", status: "active" }],
      },
    }),
  );
  await page.route(/\/api\/gestao\/pedidos(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        complete: true,
        nextCursor: null,
        items: [
          {
            requestId,
            publicRoundRef: "one",
            revision: 3,
            agentId,
            accountRef: "acct-sul",
            accountName: "Matriz",
            agentName: "Sul",
            deadlineAt: expiresAt(),
            status: "pending",
            currentAccess: false,
          },
        ],
      },
    }),
  );
}
test("revisão da IA remove referência da URL e aguarda decisão humana", async ({ page }) => {
  await mockOwner(page);
  const sent: unknown[] = [];
  await page.route("**/api/gestao/pedidos/*/decisao", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({
      json: { status: "confirmed", attemptId: "fixture", action: "approve" },
    });
  });
  await page.goto(
    "/app/#/inbox?requestId=" + requestId + "&expectedRevision=3&review=opaque_fixture",
  );
  await expect(page.getByRole("radio", { name: /Gestão do servidor/ })).toBeChecked();
  await expect(page).not.toHaveURL(/opaque_fixture/);
  await fillLogin(page, "Gestão do servidor");
  await expect(page.getByText("Revisão preparada pela IA", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("opaque_fixture");
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect(sent).toEqual([]);
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  await page.getByRole("button", { name: "Aprovar pedido", exact: true }).click();
  await expect(page.getByText(/Confira o resultado na caixa/)).toBeVisible();
  expect(sent).toEqual([
    {
      attemptId: expect.any(String),
      decision: "approve",
      requestId,
      expectedRevision: 3,
      review: "opaque_fixture",
    },
  ]);
});
test("revisão obsoleta não oferece decisão manual automática", async ({ page }) => {
  await mockOwner(page);
  await page.goto("/app/#/inbox?requestId=" + requestId + "&expectedRevision=2&review=obsolete");
  await fillLogin(page, "Gestão do servidor");
  await expect(page.getByText(/Pedido indisponível ou alterado/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toHaveCount(0);
});
test("revisão de vínculo descarta a resposta tardia e só revoga o par confirmado", async ({
  page,
}) => {
  await mockOwner(page);
  let sent = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/gestao/clientes/revisao", async (route) => {
    if (route.request().postDataJSON().review === "first") await gate;
    await route.fulfill({
      json: { clientId: requestId, agentId, action: "revoke", expiresAt: expiresAt() },
    });
  });
  await page.route("**/api/gestao/agentes/*/revogar", (route) => {
    sent++;
    expect(route.request().url()).toContain("/" + agentId + "/revogar");
    expect(route.request().postDataJSON()).toEqual({
      clientId: requestId,
      review: "second",
      confirmed: true,
    });
    return route.fulfill({ json: { ok: true } });
  });
  await login(page, "Gestão do servidor");
  await page.getByRole("link", { name: "Meu perfil" }).click();
  const toggle = page.getByText("Revisar alteração de cliente proposta pela IA");
  await toggle.click();
  const code = page.getByLabel("Código de revisão da IA");
  await code.fill("first");
  const request = page.waitForRequest("**/api/gestao/clientes/revisao");
  await page.getByRole("button", { name: "Conferir proposta" }).click();
  await request;
  await toggle.click();
  await expect(code).toHaveValue("");
  release();
  await toggle.click();
  await expect(code).toBeEnabled();
  expect(sent).toBe(0);
  await code.fill("second");
  await page.getByRole("button", { name: "Conferir proposta" }).click();
  await page.getByRole("button", { name: "Confirmar · Revogar acesso ao agente" }).click();
  await expect(page.getByText(/Alteração confirmada. Consulte/)).toBeVisible();
  expect(sent).toBe(1);
});
test("cadastro sem agente e revisão da IA exigem consulta, prévia e decisão humana", async ({
  page,
}) => {
  await mockOwner(page);
  const confirmed: unknown[] = [];
  await page.route("**/api/gestao/clientes/revisao", (route) =>
    route.fulfill({ json: { clientId: requestId, action: "blocked", expiresAt: expiresAt() } }),
  );
  await page.route("**/api/gestao/clientes/*/decidir", (route) => {
    confirmed.push(route.request().postDataJSON());
    return route.abort();
  });
  await login(page, "Gestão do servidor");
  await page.getByRole("link", { name: "Meu perfil" }).click();
  await page.getByText("Revisar alteração de cliente proposta pela IA").click();
  const prepare = async () => {
    await page.getByLabel("Código de revisão da IA").fill("fixture_code");
    await page.getByRole("button", { name: "Conferir proposta" }).click();
    await expect(page.getByText("Cliente " + requestId, { exact: true })).toBeVisible();
  };
  await prepare();
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  expect(confirmed).toEqual([]);
  await prepare();
  await page.getByRole("button", { name: "Confirmar · Bloquear cliente" }).click();
  await expect(page.getByText(/Sem confirmação. Confira o cadastro/u)).toBeVisible();
  expect(confirmed).toEqual([{ action: "blocked", review: "fixture_code", confirmed: true }]);
  await page.getByRole("link", { name: "Tokens e conexões" }).click();
  await page.getByRole("checkbox", { name: /Autorizar /u }).check();
  await page.getByLabel("Nome do token").fill("Clientes");
  await page.getByRole("checkbox", { name: /Preparar aprovação/u }).check();
  const issue = page.getByRole("button", { name: "Emitir token de gestão" });
  await expect(issue).toBeDisabled();
  await page.getByRole("checkbox", { name: "Consultar cadastro de cliente por ID" }).check();
  await expect(issue).toBeEnabled();
  await page.getByRole("checkbox", { name: "Listar meus agentes" }).check();
  await expect(issue).toBeDisabled();
});
test("preparação exige consulta e OAuth revoga apenas conexão escolhida", async ({ page }) => {
  await mockOwner(page);
  const sent: string[] = [];
  await page.route("**/api/gestao/oauth/conexoes", (route) =>
    route.fulfill({
      json: {
        connections: ["alpha", "beta"]
          .filter((id) => !sent.includes(id))
          .map((id) => ({
            connectionId: id,
            tokenId: "fixture",
            clientId: id + " app",
            applicationAvailable: id === "alpha",
            expiresAt: expiresAt(),
            actions:
              id === "alpha"
                ? ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"]
                : ["consultar_metricas_do_hub"],
            agentIds: [agentId],
          })),
      },
    }),
  );
  await page.route("**/api/gestao/oauth/conexoes/*/revogar", (route) => {
    sent.push(route.request().url().split("/").at(-2)!);
    return route.fulfill({ status: 204 });
  });
  await login(page, "Gestão do servidor");
  await page.getByRole("link", { name: "Tokens e conexões" }).click();
  await page.getByRole("checkbox", { name: /Autorizar / }).check();
  await page.getByRole("checkbox", { name: /Preparar decisão/ }).check();
  await page.getByRole("checkbox", { name: /Sul/ }).check();
  await page.getByLabel("Nome do token").fill("Revisão");
  const issue = page.getByRole("button", { name: "Emitir token de gestão" });
  await expect(issue).toBeDisabled();
  await page.getByRole("checkbox", { name: "Listar solicitações recebidas" }).check();
  await expect(issue).toBeEnabled();
  await page.getByRole("tab", { name: /ChatGPT/ }).click();
  await expect(page.getByLabel("Endereço OAuth da gestão")).toHaveValue(/\/mcp\/gestao\/chatgpt$/);
  await expect(page.getByText(/no token e no consentimento desta conexão/)).toBeVisible();
  await page.getByRole("tab", { name: "Conexões e delegação" }).click();
  const alpha = page.getByRole("article").filter({ hasText: "alpha app" });
  await expect(alpha).toContainText("Preparar decisão de acesso");
  await expect(alpha).toContainText("Revogar a conexão invalida os links");
  const beta = page.getByRole("article").filter({ hasText: "beta app" });
  await expect(beta).toContainText("Administração global");
  await expect(beta).toContainText("O acesso está suspenso");
  await expect(beta).toContainText("toda a instância");
  await expect(page.getByRole("article").filter({ hasText: "beta app" })).not.toContainText(
    "Preparar decisão de acesso",
  );
  await page
    .getByRole("article")
    .filter({ hasText: "alpha app" })
    .getByRole("button", { name: "Revogar conexão" })
    .click();
  expect(sent).toEqual([]);
  await page.getByRole("button", { name: "Confirmar revogação da conexão" }).click();
  await expect(page.getByText("beta app", { exact: true })).toBeVisible();
  await expect(page.getByText("alpha app", { exact: true })).toHaveCount(0);
  expect(sent).toEqual(["alpha"]);
});
test("troca do segredo exige confirmação, limpa credenciais e não repete POST", async ({
  page,
}) => {
  await mockOwner(page);
  const sent: unknown[] = [];
  const token = {
    tokenId: requestId,
    name: "Regional",
    revokedAt: null,
    expiresAt: expiresAt(),
    authorizationVersion: 4,
    actions: ["listar_meus_agentes"],
    agentIds: [agentId],
  };
  await page.route("**/api/gestao/tokens", (route) => route.fulfill({ json: { tokens: [token] } }));
  await page.route("**/api/gestao/tokens/*/rotacionar", (route) => {
    sent.push(route.request().postDataJSON());
    token.authorizationVersion++;
    if (sent.length === 1) return route.abort();
    return route.fulfill({ json: { tokenId: requestId, bearer: "secret-fixture" } });
  });
  await login(page, "Gestão do servidor");
  await page.getByRole("link", { name: "Tokens e conexões" }).click();
  await page.getByRole("tab", { name: "Tokens cadastrados" }).click();
  const list = page.locator("#access-token-list");
  for (const version of [4, 5]) {
    await list.getByRole("button", { name: "Trocar segredo" }).click();
    await expect(list.getByLabel("Senha do proprietário")).toHaveValue("");
    await list.getByLabel("E-mail do proprietário").fill("fixture@example.test");
    await list.getByLabel("Senha do proprietário").fill("fixture");
    const submit = list.getByRole("button", { name: "Confirmar troca" });
    await expect(submit).toBeDisabled();
    await list.getByRole("checkbox", { name: /Entendo/ }).check();
    await submit.click();
    await expect(list.getByLabel("Senha do proprietário")).toHaveCount(0);
    if (version === 4) {
      await expect(list.getByRole("alert")).toContainText("Atualize a lista");
      await list.getByRole("button", { name: "Atualizar lista" }).click();
    }
    expect(sent.at(-1)).toEqual({
      expectedVersion: version,
      email: "fixture@example.test",
      password: "fixture",
      confirmed: true,
    });
  }
  const field = page.getByLabel("Token para conectar o cliente ou testar");
  await expect(field).toHaveValue("secret-fixture");
  await expect(field).toHaveAttribute("type", "password");
  expect(sent).toHaveLength(2);
});
test("conexões entre contas separam credenciais e confirmação da prévia", async ({ page }) => {
  await mockOwner(page);
  const sent: unknown[] = [];
  const details = {
    id: "convite",
    persona: "Compras",
    personaId: "persona",
    clientId: "filial",
    agentId: "agente-sul",
    name: "Pedidos",
    purpose: "Conferência",
    environment: "teste",
    dialect: "mssql",
    expiresAt: expiresAt(),
  };
  await page.route("**/api/admin/contas/contribuicoes", (route) => {
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      return route.fulfill({
        json: sent.length === 1 ? { authorized: true } : { sourceId: "base-sul" },
      });
    }
    return route.fulfill({
      json: {
        items: [
          sent.length === 0
            ? { ...details, role: "source", ready: false }
            : {
                ...details,
                role: "owner",
                ready: true,
                review: "previa",
                database: "vendas_sul",
                similar: [],
              },
        ],
      },
    });
  });
  await login(page, "Cliente");
  await page.getByRole("link", { name: "Minhas contas", exact: true }).click();
  const area = page.getByRole("region", { name: "Conexões entre contas" });
  const read = area.getByRole("button", { name: "Conferir solicitações de conexão" });
  const open = area.getByRole("button", { name: "Revisar solicitação" });
  await read.click();
  await open.click();
  await area.getByLabel("E-mail da conta da base").fill("sul@fixture.test");
  await area.getByLabel("Senha da conta da base").fill("fixture");
  const token = area.getByLabel("Token técnico da base");
  await expect(token).toHaveAttribute("type", "password");
  await token.fill("fixture-secret");
  await area.getByRole("checkbox").check();
  await area.getByRole("button", { name: "Verificar e autorizar a conexão" }).click();
  await expect(area).toContainText("Prévia enviada");
  await expect(token).toHaveCount(0);
  await read.click();
  await open.click();
  await expect(area).toContainText("vendas_sul");
  await expect(token).toHaveCount(0);
  await area.getByRole("checkbox").check();
  await area.getByRole("button", { name: "Confirmar cadastro da base" }).click();
  await expect(area).toContainText("base-sul");
  expect(sent).toEqual([
    {
      step: "authorize",
      id: "convite",
      confirmed: true,
      email: "sul@fixture.test",
      password: "fixture",
      clientToken: "fixture-secret",
    },
    { step: "confirm", id: "convite", confirmed: true, review: "previa" },
  ]);
});
test("vínculos multicliente distinguem conta autenticada, persona e versão", async ({ page }) => {
  await mockOwner(page);
  const sent: unknown[] = [];
  const additional = { id: "link-sul", hubClientId: "client-sul", version: 5, status: "active" };
  const owner = { id: "link-owner", hubClientId: "client-owner", version: 2, status: "active" };
  const links = [owner];
  const writes: unknown[] = [];
  const grants: unknown[] = [];
  await page.route("**/api/admin/personas/a/contas/permissoes", (route) => {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON();
      writes.push(payload);
      grants.push({ ...payload, id: "grant" });
      return route.fulfill({ status: 201, json: { id: "grant" } });
    }
    return route.fulfill({
      json: { tokens: [{ id: "token", name: "Atendimento", version: 7, expiresAt: null, grants }] },
    });
  });
  await page.route("**/api/admin/personas/a/contas/permissoes/grant/revogar", (route) => {
    writes.push(route.request().postDataJSON());
    grants.pop();
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/admin/contas/session-sul/agentes", (route) =>
    route.fulfill({
      json: { agentes: [{ agentId, displayName: "Loja Sul", catalogActive: true }] },
    }),
  );
  await page.route("**/api/admin/contas", (route) =>
    route.fulfill({
      json: {
        ownerClientId: "client-owner",
        contas: [
          {
            accountRef: "session-sul",
            clientId: "client-sul",
            displayName: "Filial Sul",
            status: "active",
            role: "additional",
          },
        ],
      },
    }),
  );
  await page.route("**/api/admin/personas", (route) =>
    route.fulfill({
      json: {
        personas: [
          { id: "a", name: "Comercial", specialty: "Vendas", active: true },
          { id: "b", name: "Compras", specialty: "Estoque", active: true },
        ],
      },
    }),
  );
  await page.route("**/api/admin/personas/*/fontes", (route) =>
    route.fulfill({ json: { fontes: [] } }),
  );
  await page.route("**/api/admin/personas/*/skills", (route) =>
    route.fulfill({ json: { skills: [] } }),
  );
  await page.route("**/api/admin/personas/b/contas", (route) =>
    route.fulfill({ json: { contas: [] } }),
  );
  await page.route("**/api/admin/personas/a/contas", (route) => {
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      links.push(additional);
      return route.fulfill({ json: { conta: additional } });
    }
    return route.fulfill({ json: { contas: links } });
  });
  await page.route("**/api/admin/personas/a/contas/link-sul/desvincular", (route) => {
    sent.push(route.request().postDataJSON());
    links.pop();
    return route.fulfill({ status: 204 });
  });
  await login(page, "Cliente");
  await page.getByRole("link", { name: "Minhas contas", exact: true }).click();
  const picker = page.locator(".switcher select");
  await picker.selectOption("a");
  const area = page.getByRole("region", { name: "Contas da persona" });
  const add = area.getByRole("button", { name: "Vincular Filial Sul" });
  await add.click();
  expect(sent).toHaveLength(0);
  await area.getByRole("button", { name: "Confirmar vínculo" }).click();
  await expect(area.getByText("Conta vinculada à persona.")).toBeVisible();
  const steps: string[] = [];
  const id = "9058e9d9-a82f-46c3-bce0-e003473103b5";
  await page.route("**/api/admin/personas/a/contas/acoes", (route) => {
    const { step, accountRef } = route.request().postDataJSON() as {
      step: string;
      accountRef: string;
    };
    expect(accountRef).toBe("session-sul");
    steps.push(step);
    if (step === "list")
      return route.fulfill({
        json: {
          actions: [
            { key: "action", label: "Relatório", agentId: "agente", actionId: "relatorio" },
          ],
        },
      });
    if (step === "run") return route.abort();
    return route.fulfill({ json: { id, status: step === "prepare" ? "prepared" : "succeeded" } });
  });
  await area.getByText("Ações publicadas do agente").click();
  await area.getByRole("combobox", { name: "Conta vinculada" }).selectOption("session-sul");
  await area.getByRole("button", { name: "Ver ações" }).click();
  await area.getByLabel("Ação e agente").selectOption("action");
  const credential = area.getByLabel("Credencial da ação");
  await credential.fill("credencial-de-teste");
  await area.getByRole("button", { name: "Validar sem executar" }).click();
  const confirmRun = area.getByRole("button", { name: "Confirmar execução" });
  await expect(confirmRun).toBeDisabled();
  await expect(credential).toHaveValue("");
  await credential.fill("credencial-de-teste");
  await confirmRun.click();
  await expect(area.getByText(/Sem confirmação. Verifique a conta/)).toBeVisible();
  await expect(confirmRun).toHaveCount(0);
  await credential.fill("credencial-de-teste");
  await area.getByRole("button", { name: "Consultar estado" }).click();
  await expect(area.getByText(/Concluída · Referência/)).toBeVisible();
  expect(steps).toEqual(["list", "prepare", "run", "status"]);
  const linked = area.getByRole("button", { name: "Desvincular", exact: true });
  await expect(linked).toHaveCount(2);
  const panel = area.getByRole("region", { name: "Permissões da IA por conta" });
  await panel.getByRole("button", { name: "Gerenciar permissões dos tokens" }).click();
  await panel.getByLabel("Token da persona").selectOption("token");
  const select = panel.getByLabel("Conta para nova permissão");
  await select.selectOption("link-sul");
  await panel.getByLabel(/Loja Sul/).check();
  await panel.getByLabel(/Consultar agentes/).check();
  await expect(panel.getByLabel(/novos IDs/)).toBeDisabled();
  await panel.getByLabel(/Solicitar acesso/).check();
  await panel.getByLabel(/novos IDs/).check();
  await select.selectOption("link-owner");
  await expect(panel.getByLabel(/Consultar agentes/)).not.toBeChecked();
  await select.selectOption("link-sul");
  await panel.getByLabel(/Loja Sul/).check();
  await panel.getByLabel(/Consultar agentes/).check();
  const date = await page.evaluate(() => {
    const value = new Date(Date.now() + 3600000);
    return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  await panel.getByLabel(/Validade da permissão/).fill(date);
  await panel.getByRole("button", { name: "Revisar permissão" }).click();
  expect(writes).toEqual([]);
  await panel.getByRole("button", { name: "Confirmar permissão" }).click();
  await expect(panel.getByText("Permissão concedida.")).toBeVisible();
  expect(writes).toEqual([
    {
      tokenId: "token",
      tokenVersion: 7,
      accountLinkId: "link-sul",
      accountLinkVersion: 5,
      accountRef: "session-sul",
      agentIds: [agentId],
      actions: ["consultar"],
      attemptId: expect.any(String),
      expiresAt: expect.any(String),
    },
  ]);
  await panel.getByRole("button", { name: "Revogar permissão" }).click();
  await panel.getByRole("button", { name: "Confirmar revogação" }).click();
  await expect(panel.getByText("Permissão revogada.")).toBeVisible();
  expect(writes.at(-1)).toEqual({ tokenId: "token", tokenVersion: 7 });
  await linked.last().click();
  await picker.selectOption("b");
  await expect(area.getByText("Nenhuma conta vinculada a esta persona.")).toBeVisible();
  await expect(area.getByRole("button", { name: "Confirmar desvinculação" })).toHaveCount(0);
  expect(sent).toEqual([
    { accountRef: "session-sul", attemptId: expect.stringMatching(/^[0-9a-f-]{36}$/u) },
  ]);
  await picker.selectOption("a");
  await linked.last().click();
  await area.getByRole("button", { name: "Confirmar desvinculação" }).click();
  await expect(area.getByText("Conta desvinculada da persona.")).toBeVisible();
  await expect(linked).toHaveCount(1);
  expect(sent.at(-1)).toEqual({ expectedVersion: 5 });
});

test("F09 só envia alteração global após a revisão do administrador", async ({ page }) => {
  await mockApis(page, true, true);
  const agentId = "15138845-8555-41b5-90b1-c30d39e9329b",
    ticket = "39800237-68a8-457c-9ff0-f038ce69a67f";
  const sent: unknown[] = [];
  await page.route("**/api/gestao/global/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/agentes"))
      return route.fulfill({
        json: {
          agents: [{ agentId, name: "Agente de teste", status: "active" }],
          total: 1,
          page: 1,
        },
      });
    if (path.endsWith("/previa"))
      return route.fulfill({
        json: {
          ticket,
          expiresAt: expiresAt(),
          change: { agentId },
          impact: { name: "Agente de teste", status: "active", links: 2 },
        },
      });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { confirmed: true } });
  });
  await login(page, "Gestão do servidor");
  await page.getByRole("link", { name: "Meu perfil" }).click();
  await page.getByRole("link", { name: "Abrir administração global" }).click();
  await page.getByText("Catálogo e acesso de usuários", { exact: true }).click();
  await page.getByRole("button", { name: "Consultar catálogo global" }).click();
  await page.getByRole("button", { name: "Revisar desativação" }).click();
  const submit = page.getByRole("button", { name: "Confirmar alteração global" });
  await expect(submit).toBeVisible();
  expect(sent).toEqual([]);
  await submit.click();
  await expect.poll(() => sent).toEqual([{ ticket, confirmed: true }]);
  await expect(submit).toHaveCount(0);
});

test("cliente pede um UUID fora da lista e acompanha reenvio, vínculo e reabertura", async ({
  page,
}) => {
  await mockApis(page);
  let state = "empty";
  const actions: Record<string, unknown>[] = [];
  await page.route("**/api/admin/contas/*/agentes", (route) =>
    route.fulfill({
      json: {
        agentes:
          state === "active"
            ? [{ agentId, accessStatus: "approved", catalogActive: true, displayName: "Norte" }]
            : [],
      },
    }),
  );
  await page.route(
    /\/api\/admin\/contas\/acct-matriz\/pedidos(?:\/[^/]+\/reenviar)?(?:\?.*)?$/,
    async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        actions.push(body);
        state = body.action === "request" ? "waiting" : "pending";
        await route.fulfill({ json: { ...body, status: "confirmed", nextAction: "follow" } });
        return;
      }
      await route.fulfill({
        json: {
          complete: true,
          pageVerified: true,
          nextCursor: null,
          items:
            state === "empty"
              ? []
              : [
                  {
                    requestId,
                    agentId,
                    accountRef: "acct-matriz",
                    agentName: "Norte",
                    accountName: "Matriz",
                    revision: 4,
                    status: state === "active" || state === "removed" ? "approved" : "pending",
                    currentAccess: state === "active",
                    canReopen: state === "removed",
                    resendAfter:
                      state === "waiting"
                        ? expiresAt()
                        : state === "pending"
                          ? "2020-01-01T00:00:00Z"
                          : null,
                  },
                ],
        },
      });
    },
  );
  await login(page, "Cliente");
  await page.getByRole("link", { name: "Agentes e solicitações", exact: true }).click();
  const send = page.getByRole("button", { name: "Solicitar acesso", exact: true });
  const id = page.getByLabel("UUID do novo agente");
  await id.fill("invalido");
  await expect(send).toBeDisabled();
  await id.fill(agentId.toUpperCase());
  await send.click();
  await expect(page.getByRole("button", { name: "Acompanhar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reenviar aviso" })).toHaveCount(0);
  expect(actions).toEqual([
    expect.objectContaining({
      agentId,
      accountRef: "acct-matriz",
      action: "request",
      expectedRevision: null,
      requestId: null,
    }),
  ]);
  state = "pending";
  await page.getByRole("button", { name: "Acompanhar" }).click();
  await page.getByRole("button", { name: "Reenviar aviso" }).click();
  await expect.poll(() => actions.length).toBe(2);
  expect(actions[1]).toMatchObject({
    agentId,
    action: "resend",
    requestId,
    expectedRevision: 4,
    expectedStatus: "pending",
  });
  state = "active";
  const refresh = page.getByRole("button", { name: "Aplicar filtros" });
  await refresh.click();
  await expect(page.getByRole("button", { name: "Abrir cadastro da base" })).toBeVisible();
  state = "removed";
  await refresh.click();
  await expect(page.getByRole("button", { name: "Reabrir pedido" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Abrir cadastro da base" })).toHaveCount(0);
  await page.getByRole("button", { name: "Reabrir pedido" }).click();
  await expect.poll(() => actions.length).toBe(3);
  expect(actions[2]).toMatchObject({
    agentId,
    action: "reopen",
    requestId,
    expectedRevision: 4,
    expectedStatus: "approved",
  });
});
for (const client of [true, false]) {
  test("paginação e filtros de pedidos de " + (client ? "Cliente" : "Gestão"), async ({ page }) => {
    await mockApis(page);
    const pages: string[] = [];
    await page.route(
      client
        ? /\/api\/admin\/contas\/acct-matriz\/pedidos(?:\?.*)?$/
        : /\/api\/gestao\/pedidos(?:\?.*)?$/,
      async (route) => {
        const query = new URL(route.request().url()).searchParams;
        const cursor = query.get("cursor") ?? "1";
        pages.push(cursor + "-" + (query.get("q") ?? ""));
        await route.fulfill({
          json: {
            complete: cursor === "2",
            pageVerified: true,
            nextCursor: cursor === "2" ? null : "2",
            items: [
              {
                requestId,
                agentId,
                accountRef: "acct-matriz",
                agentName: "Agente página " + cursor,
                accountName: "Matriz",
                revision: 3,
                status: "pending",
                currentAccess: false,
              },
            ],
          },
        });
      },
    );
    await login(page, client ? "Cliente" : "Gestão do servidor");
    if (client)
      await page.getByRole("link", { name: "Agentes e solicitações", exact: true }).click();
    const next = page.getByRole("button", { name: "Próxima página", exact: true });
    await expect(next).toBeEnabled();
    await expect(
      page.getByRole("button", { name: client ? "Acompanhar" : "Aprovar", exact: true }),
    ).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Buscar pedidos" });
    await search.fill("Norte");
    await page.getByRole("button", { name: "Aplicar filtros" }).click();
    await expect.poll(() => pages.at(-1)).toBe("1-Norte");
    await next.click();
    await expect(page.getByRole("heading", { name: "Agente página 2" })).toBeVisible();
    await expect(next).toBeDisabled();
    await page.getByRole("button", { name: "Página anterior", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Agente página 1" })).toBeVisible();
    expect(pages.slice(-3)).toEqual(["1-Norte", "2-Norte", "1-Norte"]);
  });
}
