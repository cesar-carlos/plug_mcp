import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  GESTAO_I02_PLAYWRIGHT_FIXTURE,
  type GestaoI02PlaywrightFixture,
} from "../helpers/gestao-i02/harness.js";
import { GESTAO_I02_MCP_ORIGIN } from "../helpers/gestao-i02/resources.js";

const fixture = JSON.parse(
  readFileSync(resolve(GESTAO_I02_PLAYWRIGHT_FIXTURE), "utf8"),
) as GestaoI02PlaywrightFixture;

const capturePosts = (page: Page): string[] => {
  const urls: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") {
      urls.push(new URL(request.url()).pathname);
    }
  });
  return urls;
};

async function login(page: Page, profile: "client" | "management", email: string): Promise<void> {
  await page.goto("/app");
  await page
    .getByRole("radio", { name: profile === "management" ? /Gestão do servidor/u : /^Cliente/u })
    .check();
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(fixture.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

async function logout(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
}

interface InboxRow {
  readonly requestId: string;
  readonly revision: number;
  readonly publicRef?: string;
  readonly agentId: string;
  readonly accountRef?: string;
}

const inboxRows = (body: unknown): InboxRow[] => {
  if (typeof body !== "object" || body === null || !("items" in body)) {
    return [];
  }
  const items = (body as { items?: unknown }).items;
  return Array.isArray(items) ? (items as InboxRow[]) : [];
};

const jsonHeaders = (csrf?: string): Record<string, string> => ({
  Origin: GESTAO_I02_MCP_ORIGIN,
  "Content-Type": "application/json",
  ...(csrf ? { "x-csrf-token": csrf } : {}),
});

async function loginClientApi(page: Page, email: string): Promise<string> {
  const login = await page.request.post("/api/admin/login", {
    data: { email, password: fixture.password },
    headers: jsonHeaders(),
  });
  expect(login.ok()).toBeTruthy();
  return ((await login.json()) as { csrfToken: string }).csrfToken;
}

async function loginGestaoApi(page: Page, email: string): Promise<string> {
  const login = await page.request.post("/api/gestao/login", {
    data: { email, password: fixture.password },
    headers: jsonHeaders(),
  });
  expect(login.ok()).toBeTruthy();
  return ((await login.json()) as { csrfToken: string }).csrfToken;
}

async function bindClientRequestId(
  page: Page,
  csrf: string,
  accountRef: string,
  agentId: string,
): Promise<InboxRow> {
  const listed = await page.request.get(`/api/admin/contas/${accountRef}/pedidos`, {
    headers: jsonHeaders(csrf),
  });
  expect(listed.ok()).toBeTruthy();
  const item = inboxRows(await listed.json()).find(
    (row) => row.agentId === agentId && row.accountRef === accountRef,
  );
  expect(item?.requestId).toEqual(expect.any(String));
  if (item === undefined) {
    throw new Error(`Playwright: conta ${accountRef} sem pedido fresco do agente ${agentId}`);
  }
  expect(item.accountRef).toBe(accountRef);
  return item;
}

test.describe("I02 Playwright isolado 5288", () => {
  test("serve o Vue em /app na 5288", async ({ request }) => {
    const spa = await request.get("/app");
    expect(spa.status()).toBe(200);
    expect(spa.url()).toContain(":5288");
    expect(spa.url()).not.toContain(":5188");
    expect(await spa.text()).toMatch(/persona-v2|Se7e/u);
  });

  test("volta: Filial Sul solicita e o dono aprova em /decisao, não /confirmacao", async ({
    page,
  }) => {
    const paths = capturePosts(page);
    await login(page, "client", fixture.filialSulEmail);
    await page
      .locator(".console-navigation")
      .getByRole("link", { name: "Agentes e solicitações", exact: true })
      .click();
    await expect(page.locator("#agents-title")).toBeVisible();
    const postedPedido = page.waitForResponse((response) => {
      const pathname = new URL(response.url()).pathname;
      return response.request().method() === "POST" && pathname.endsWith("/pedidos");
    });
    await page.getByRole("button", { name: "Solicitar acesso", exact: true }).click();
    expect((await postedPedido).ok()).toBeTruthy();
    await logout(page);
    await login(page, "management", fixture.agentOwnerEmail);
    await expect(page.locator("#inbox-title")).toBeVisible();
    await page.getByRole("button", { name: "Aplicar filtros", exact: true }).click();
    await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Aprovar", exact: true }).click();
    await page.getByRole("button", { name: "Aprovar pedido", exact: true }).click();
    await expect.poll(() => paths.some((path) => path.includes("/decisao"))).toBe(true);
    expect(paths.some((path) => path.includes("/confirmacao"))).toBe(false);
  });

  test("ida: pedido fresco no Vue; dono clica Aprovar em HTML /confirmacao (não /decisao)", async ({
    page,
  }) => {
    const paths = capturePosts(page);
    await login(page, "client", fixture.matrizEmail);
    await page
      .locator(".console-navigation")
      .getByRole("link", { name: "Agentes e solicitações", exact: true })
      .click();
    await expect(page.locator("#agents-title")).toBeVisible();
    const postedPedido = page.waitForResponse((response) => {
      const pathname = new URL(response.url()).pathname;
      return response.request().method() === "POST" && pathname.endsWith("/pedidos");
    });
    await page.getByRole("button", { name: "Solicitar acesso", exact: true }).click();
    expect((await postedPedido).ok()).toBeTruthy();
    const clientCsrf = await loginClientApi(page, fixture.matrizEmail);
    const matrizItem = await bindClientRequestId(
      page,
      clientCsrf,
      fixture.matrizClientId,
      fixture.vendasOwnedId,
    );
    expect(matrizItem.accountRef).not.toBe(fixture.filialSulClientId);
    const matrizRequestId = matrizItem.requestId;
    const csrf = await loginGestaoApi(page, fixture.agentOwnerEmail);
    const inbox = await page.request.get("/api/gestao/pedidos", {
      headers: jsonHeaders(csrf),
    });
    expect(inbox.ok()).toBeTruthy();
    const item = inboxRows(await inbox.json()).find((row) => row.requestId === matrizRequestId);
    expect(item?.requestId).toBe(matrizRequestId);
    expect(item?.accountRef).toBe(fixture.matrizClientId);
    expect(item?.accountRef).not.toBe(fixture.filialSulClientId);
    if (item === undefined) {
      throw new Error("Playwright ida: caixa do dono sem o requestId da Matriz");
    }
    const issued = await page.request.post("/api/gestao/tokens", {
      data: {
        name: "Playwright I02 HTML",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
        agentIds: [fixture.vendasOwnedId],
      },
      headers: jsonHeaders(csrf),
    });
    expect(issued.ok()).toBeTruthy();
    const bearer = ((await issued.json()) as { bearer: string }).bearer;
    const prepared = await page.request.post("/mcp/gestao", {
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: matrizRequestId, expectedRevision: item.revision },
        },
      },
      headers: {
        Origin: GESTAO_I02_MCP_ORIGIN,
        Authorization: `Bearer ${bearer}`,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
    });
    expect(prepared.ok()).toBeTruthy();
    await page.goto(`/confirmacao/${matrizRequestId}`);
    await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Recusar", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Aprovar", exact: true }).click();
    await expect(
      page.locator(`[data-estado=approved][data-request-id="${matrizRequestId}"]`),
    ).toBeVisible();
    await expect.poll(() => paths.some((path) => path.includes("/confirmacao"))).toBe(true);
    expect(paths.filter((path) => path.includes("/decisao"))).toEqual([]);
  });

  test("ida Recusar: pedido fresco Matriz no HTML /confirmacao; estado rejected; sem /decisao", async ({
    page,
  }) => {
    const paths = capturePosts(page);
    const clientCsrf = await loginClientApi(page, fixture.matrizEmail);
    const asked = await page.request.post(`/api/admin/contas/${fixture.matrizClientId}/pedidos`, {
      data: {
        attemptId: randomUUID(),
        agentId: fixture.tetoAgentId,
        action: "request",
        requestId: null,
        expectedRevision: null,
      },
      headers: jsonHeaders(clientCsrf),
    });
    expect(asked.ok()).toBeTruthy();
    const matrizItem = await bindClientRequestId(
      page,
      clientCsrf,
      fixture.matrizClientId,
      fixture.tetoAgentId,
    );
    expect(matrizItem.accountRef).toBe(fixture.matrizClientId);
    expect(matrizItem.accountRef).not.toBe(fixture.filialSulClientId);
    const matrizRequestId = matrizItem.requestId;
    const csrf = await loginGestaoApi(page, fixture.agentOwnerEmail);
    const inbox = await page.request.get("/api/gestao/pedidos", {
      headers: jsonHeaders(csrf),
    });
    expect(inbox.ok()).toBeTruthy();
    const item = inboxRows(await inbox.json()).find((row) => row.requestId === matrizRequestId);
    expect(item?.requestId).toBe(matrizRequestId);
    expect(item?.accountRef).toBe(fixture.matrizClientId);
    expect(item?.accountRef).not.toBe(fixture.filialSulClientId);
    if (item === undefined) {
      throw new Error("Playwright Recusar: caixa do dono sem o requestId da Matriz");
    }
    const issued = await page.request.post("/api/gestao/tokens", {
      data: {
        name: "Playwright I02 Recusar",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas", "preparar_decisao_de_acesso"],
        agentIds: [fixture.tetoAgentId],
      },
      headers: jsonHeaders(csrf),
    });
    expect(issued.ok()).toBeTruthy();
    const bearer = ((await issued.json()) as { bearer: string }).bearer;
    const prepared = await page.request.post("/mcp/gestao", {
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "preparar_decisao_de_acesso",
          arguments: { requestId: matrizRequestId, expectedRevision: item.revision },
        },
      },
      headers: {
        Origin: GESTAO_I02_MCP_ORIGIN,
        Authorization: `Bearer ${bearer}`,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
    });
    expect(prepared.ok()).toBeTruthy();
    await page.goto(`/confirmacao/${matrizRequestId}`);
    await expect(page.getByRole("button", { name: "Recusar", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Recusar", exact: true }).click();
    await expect(
      page.locator(`[data-estado=rejected][data-request-id="${matrizRequestId}"]`),
    ).toBeVisible();
    await expect.poll(() => paths.some((path) => path.includes("/confirmacao"))).toBe(true);
    expect(paths.filter((path) => path.includes("/decisao"))).toEqual([]);
  });

  test("Vue persona M05 HTTP envia { entries } (titular sem persona continua memória)", async ({
    page,
  }) => {
    const paths: { method: string; path: string; body: unknown }[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST") {
        return;
      }
      const pathname = new URL(request.url()).pathname;
      if (!pathname.endsWith("/grants") && !pathname.endsWith("/consentimento")) {
        return;
      }
      let body: unknown;
      try {
        body = request.postDataJSON();
      } catch {
        body = request.postData();
      }
      paths.push({ method: request.method(), path: pathname, body });
    });
    await login(page, "client", fixture.matrizEmail);
    await expect(page.getByRole("button", { name: "Sair", exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: /^Persona/ }).selectOption(fixture.personaId);
    await page
      .locator(".console-navigation")
      .getByRole("link", { name: "Tokens e conexões", exact: true })
      .click();
    await page.getByRole("tab", { name: "Novo token", exact: true }).click();
    const mount = page.locator("#gestao-permissions-mount");
    await expect(mount).toBeVisible();
    await mount.getByLabel("Nome do token").fill("Persona M05 I02");
    await mount.getByRole("button", { name: "Emitir token de gestão", exact: true }).click();
    await expect.poll(() => paths.some((item) => item.path.endsWith("/grants"))).toBe(true);
    const grant = paths.find((item) => item.path.endsWith("/grants"));
    expect(grant?.body).toEqual(
      expect.objectContaining({
        originator: expect.objectContaining({ personaId: fixture.personaId }),
        entries: [],
      }),
    );
  });

  test("W03 rito Copiar e usar token no HTTP T02 (máscara e clique)", async ({ page }) => {
    await login(page, "management", fixture.agentOwnerEmail);
    await page
      .locator(".console-navigation")
      .getByRole("link", { name: "Tokens e conexões", exact: true })
      .click();
    const mount = page.locator("#gestao-management-permissions-mount");
    await expect(mount).toBeVisible();
    await expect(mount.locator("input[type=checkbox]:checked")).toHaveCount(0);
    await mount.getByLabel("Nome do token").fill("Token Playwright I02");
    await mount.getByRole("button", { name: "Emitir token de gestão", exact: true }).click();
    const copyTab = page.getByRole("tab", { name: "Copiar e usar token" });
    await expect(copyTab).toHaveAttribute("aria-selected", "true");
    const secret = page.getByLabel("Token para conectar o cliente ou testar");
    await expect(secret).toHaveAttribute("type", "password");
    await expect(secret).not.toHaveValue("");
    await expect(page.locator("code")).toHaveCount(0);
    await page.getByRole("button", { name: "Copiar token", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Copiar token novamente", exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Tokens cadastrados", exact: true }).click();
    const token = page.locator("article").filter({ hasText: "Token Playwright I02" });
    await token.getByRole("button", { name: "Revogar token" }).click();
    await token.getByRole("button", { name: "Confirmar revogação" }).click();
    await expect(token.getByText("Revogado", { exact: true })).toBeVisible();
  });

  test("Gestão lê contas e diagnóstico com sessão sem exibir métricas globais", async ({
    page,
  }) => {
    await login(page, "management", fixture.agentOwnerEmail);
    await page.getByRole("link", { name: "Meu perfil", exact: true }).click();
    await expect(page.getByRole("button", { name: "Atualizar métricas" })).toHaveCount(0);
    const response = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/gestao/clientes",
    );
    await page.getByRole("button", { name: "Listar clientes" }).click();
    expect((await response).status()).toBe(200);
    await page.getByLabel("Pesquisar no meu catálogo").fill("teto");
    await page.getByRole("button", { name: "Buscar agentes", exact: true }).click();
    await expect(page.getByText(fixture.tetoAgentId, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Selecionar agente" }).click();
    await expect(page.getByLabel("Identificador do agente")).toHaveValue(fixture.tetoAgentId);
    await page.getByRole("button", { name: "Verificar serviços" }).click();
    await expect(page.getByText("Conexão — Disponível", { exact: true })).toBeVisible();
    await expect(page.getByText("Processo — Disponível", { exact: true })).toBeVisible();
  });
  test("rota /app/setup/:code está montada (não cai no SPA)", async ({ request }) => {
    const missing = await request.get("/app/setup/not-a-valid-setup-code");
    expect(missing.status()).toBe(400);
    expect(await missing.text()).toContain("Configuração não concluída");
  });
});
