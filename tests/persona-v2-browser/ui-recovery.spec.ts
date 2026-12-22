import { expect, test, type Page } from "@playwright/test";

// Browser regressions for UI state only. All API responses and mutations are synthetic.
async function fixture(page: Page, secondActive = true) {
  const permissions = { sourceIds: [], skills: [], externalOperationIds: [], administrative: [] };
  const tokens = ["A", "B"].map((name, i) => ({
    id: `token-${i}`,
    name,
    expiresAt: null,
    revokedAt: null as string | null,
    authorizationVersion: 1,
    permissions,
    delegation: permissions,
  }));
  const state = {
    tokens,
    oauthFails: true,
    tokensFail: false,
    expired: false,
    revocations: [] as string[],
    holdRevocation: undefined as Promise<void> | undefined,
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    let status = 200;
    if (path === "/api/admin/login")
      json = { csrfToken: "fixture", expiresAt: new Date(Date.now() + 3600000).toISOString() };
    else if (path === "/api/admin/personas")
      json = {
        personas: [
          {
            id: "ui-persona",
            name: "UI fixture",
            specialty: "Review",
            instructions: "",
            active: true,
            authorizationVersion: 1,
          },
          {
            id: "second-persona",
            name: "Segunda persona",
            specialty: "Review",
            instructions: "",
            active: secondActive,
            authorizationVersion: 1,
          },
        ],
      };
    else if (path.endsWith("/fontes")) json = { fontes: [] };
    else if (path.endsWith("/skills")) json = { skills: [] };
    else if (path.endsWith("/integracoes/gestao") || path.endsWith("/integracoes/conexoes"))
      json = { connections: [] };
    else if (path.endsWith("/historico")) json = { items: [], nextCursor: null };
    else if (path.endsWith("/catalogos")) json = { catalogs: [] };
    else if (path.endsWith("/progresso"))
      json = {
        checkedAt: new Date().toISOString(),
        currentAvailabilityVerified: false,
        lastQueryAt: null,
        steps: [
          {
            id: "source",
            label: "Conectar fonte",
            state: "pendente",
            reason: "Cadastre uma fonte para começar.",
            area: "sources",
            action: "Abrir bases",
          },
        ],
      };
    else if (path.endsWith("/delegation"))
      json = { version: 1, active: false, expiresAt: null, administrative: [] };
    else if (path.endsWith("/oauth")) {
      status = state.oauthFails ? 503 : 200;
      json = state.oauthFails ? { error: { code: "UNAVAILABLE" } } : { enabled: false };
    } else if (path.endsWith("/tokens")) {
      status = state.expired ? 401 : state.tokensFail ? 503 : 200;
      json = state.expired
        ? { error: { code: "ADMIN_SESSION_EXPIRED", message: "Entre novamente." } }
        : state.tokensFail
          ? { error: { code: "UNAVAILABLE", message: "Lista indisponível na fixture." } }
          : { tokens };
    } else if (path.endsWith("/revogar")) {
      state.revocations.push(path);
      await state.holdRevocation;
      tokens.find((token) => path.includes(token.id))!.revokedAt = new Date().toISOString();
    }
    await route.fulfill({ status, json });
  });
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("review@fixture.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption("ui-persona");
  await expect(
    page.getByRole("button", { name: "Sair", exact: true, includeHidden: true }),
  ).toBeEnabled();
  return state;
}

test("atalhos de primeira base abrem o cadastro sem apagar a edição e o menu móvel fecha na mesma área", async ({
  page,
}) => {
  await fixture(page);
  await page.getByRole("link", { name: "Treinamentos", exact: true }).click();
  await page.getByRole("link", { name: "Conectar primeira base" }).click();
  const field = page.getByLabel("Nome da base", { exact: true });
  await expect(field).toBeFocused();
  await field.fill("Base temporária");
  await page.getByText("Adicionar uma base", { exact: true }).click();
  await expect(field).toBeHidden();
  await page.getByRole("link", { name: "Continuar: Abrir bases" }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Base temporária");
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  await page.getByRole("link", { name: "Bases", exact: true }).click();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#console-content")).toBeFocused();
  await expect(field).toHaveValue("Base temporária");
});

test("sem conexão o editor orienta o cadastro e Integrações pede confirmação apenas com alterações", async ({
  page,
}) => {
  await fixture(page);
  await page.getByRole("link", { name: "Treinamentos", exact: true }).click();
  const editor = page.getByRole("region", { name: "Treinamento de ação externa" });
  await expect(editor.getByText("Nenhuma integração disponível.")).toBeVisible();
  await expect(editor.getByRole("form", { name: "Contrato de skill externa" })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Recarregar skill externa" })).toBeEnabled();
  await editor.getByRole("link", { name: "Ir para Integrações" }).click();
  const create = page.getByRole("button", { name: "Cadastrar integração", exact: true });
  const field = page.getByLabel("Nome da integração", { exact: true });
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    await create.click();
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Descartar mudança da integração" }).click();
    await expect(create).toBeFocused();
  }
  await create.click();
  const bases = page.getByRole("link", { name: "Bases", exact: true });
  await bases.click();
  await expect(page.locator("#console-content")).toHaveText("Bases");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Integrações", exact: true }).click();
  await create.click();
  await page.getByLabel("Tipo da integração").selectOption("mcp_http");
  await bases.click();
  await page.getByRole("button", { name: "Continuar editando" }).click();
  await expect(page.getByLabel("Tipo da integração")).toHaveValue("mcp_http");
});

test("histórico recusa período invertido no campo final e aceita o mesmo dia", async ({ page }) => {
  await fixture(page);
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/historico?")) reads.push(request.url());
  });
  await page.getByRole("link", { name: "Histórico", exact: true }).click();
  const apply = page.getByRole("button", { name: "Aplicar filtros" });
  await expect(apply).toBeEnabled();
  await page.getByLabel("De (UTC)", { exact: true }).fill("2026-12-21");
  const end = page.getByLabel("Até (UTC)");
  await end.fill("2026-01-10");
  await apply.click();
  await expect(end).toBeFocused();
  await expect(end).toHaveAttribute("aria-invalid", "true");
  await expect(end).toHaveAccessibleDescription(
    "A data final deve ser igual ou posterior à data inicial.",
  );
  expect(reads).toHaveLength(1);
  await end.fill("2026-12-21");
  await apply.click();
  await expect.poll(() => reads.length).toBe(2);
  await expect(end).not.toHaveAttribute("aria-invalid", "true");
  expect(reads[1]).toContain("to=2026-12-21");
});

test("atalhos de acesso abrem a aba e o campo certos e o catálogo distingue lista vazia de falha", async ({
  page,
}) => {
  const state = await fixture(page);
  state.oauthFails = false;
  await page.getByRole("link", { name: "Consultas", exact: true }).click();
  await page.getByRole("link", { name: "Usar token existente" }).click();
  await expect(page.getByLabel("Token para conectar o cliente ou testar")).toBeFocused();
  await page.getByRole("link", { name: "Conhecimento", exact: true }).click();
  await page.getByRole("link", { name: "Criar novo acesso" }).click();
  await expect(page.getByLabel("Nome do consumidor", { exact: true })).toBeFocused();
  await page.getByRole("link", { name: "Conhecimento", exact: true }).click();
  await page.getByRole("link", { name: "Abrir catálogo compartilhado" }).click();
  const load = page.getByRole("button", { name: "Carregar catálogos" });
  const empty = page.getByText("Nenhum catálogo disponível para este acesso.");
  await expect(load).toBeVisible();
  await expect(empty).toBeHidden();
  await load.click();
  await expect(empty).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Catálogo", exact: true })).toBeDisabled();
  await page.route("**/api/admin/catalogos", (r) =>
    r.fulfill({
      status: 503,
      json: { error: { code: "UNAVAILABLE", message: "Falha ao ler a lista." } },
    }),
  );
  await load.click();
  await expect(page.getByRole("alert").filter({ hasText: "Falha ao ler a lista." })).toBeVisible();
  await expect(empty).toBeHidden();
});

test("abas de acesso mantêm contraste e contexto no celular e oferecem navegação por teclado", async ({
  page,
}) => {
  const state = await fixture(page);
  state.oauthFails = false;
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  const tabs = page.getByRole("tablist").getByRole("tab");
  await expect(tabs).toHaveCount(5);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    for (const tab of await tabs.all()) {
      await tab.click();
      await tab.hover();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      const id = await tab.getAttribute("aria-controls");
      expect(id).toBeTruthy();
      await expect(page.locator(`#${id}`)).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate<boolean>(`(()=>{
        const style = getComputedStyle(document.querySelector('[role="tab"][aria-selected="true"]'));
        const luminance = rgb => rgb.match(/\\d+/g).slice(0,3).map(channel => channel/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
        const colors = [style.color,style.backgroundColor].map(luminance);
        return (Math.max(...colors)+.05)/(Math.min(...colors)+.05) >= 4.5;
      })()`),
        )
        .toBe(true);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toBeInViewport({ ratio: 1 });
  await tabs.nth(1).focus();
  for (const [key, index] of [
    ["End", 4],
    ["ArrowRight", 0],
    ["ArrowLeft", 4],
    ["Home", 0],
    ["ArrowRight", 1],
  ] as const) {
    await page.keyboard.press(key);
    await expect(tabs.nth(index)).toBeFocused();
    await expect(tabs.nth(index)).toBeInViewport({ ratio: 1 });
    await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
  }
  await page.keyboard.press("Tab");
  await expect(page.locator('[role="tab"]:focus')).toHaveCount(0);
});

test("entrada permite conferir a senha e volta a ocultá-la após tentativa recusada", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route("**/api/admin/login", (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: "INVALID_CREDENTIALS", message: "Credenciais inválidas." } },
    }),
  );
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("review@fixture.test");
  const password = page.getByLabel("Senha", { exact: true });
  await expect(password).toHaveAttribute("type", "password");
  await password.fill("fixture");
  await page.getByRole("button", { name: "Mostrar senha" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(password).toHaveAttribute("type", "password");
  expect(
    await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth"),
  ).toBe(true);
});

test("cartão respeita rascunho de criação e abre o roteiro da persona escolhida", async ({
  page,
}) => {
  await fixture(page);
  const cards = page.getByRole("list", { name: "Personas cadastradas" });
  const other = cards.getByRole("button", { name: /Segunda persona/ });
  await expect(cards.getByRole("button", { name: /UI fixture/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await page.getByText("Criar uma persona", { exact: true }).click();
  const name = page
    .getByRole("form", { name: "Criar persona" })
    .getByLabel("Nome", { exact: true });
  await name.fill("Rascunho");
  await other.click();
  await page.getByRole("button", { name: "Continuar editando" }).click();
  await expect(name).toHaveValue("Rascunho");
  await expect(page.getByRole("combobox", { name: "Persona", exact: true })).toHaveValue(
    "ui-persona",
  );
  await other.click();
  await page.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(page.getByRole("combobox", { name: "Persona", exact: true })).toHaveValue(
    "second-persona",
  );
  await expect(page.locator("#console-content")).toHaveText("Visão geral");
  await expect(page.locator("#console-content")).toBeFocused();
  await expect(page.getByRole("progressbar", { name: "Etapas concluídas" })).toHaveAttribute(
    "max",
    "1",
  );
  await expect(page.getByRole("complementary", { name: "Próximo passo recomendado" })).toHaveCount(
    1,
  );
});

test("reabrir o cartão da persona suspensa mantém acesso à gestão sem carregar o roteiro", async ({
  page,
}) => {
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/personas/second-persona/")) reads.push(request.url());
  });
  await fixture(page, false);
  const card = page
    .getByRole("list", { name: "Personas cadastradas" })
    .getByRole("button", { name: /Segunda persona/ });
  await card.click();
  await expect(page.locator("#console-content")).toHaveText("Visão geral");
  await page.getByRole("link", { name: "Personas", exact: true }).click();
  await expect(card).toHaveAttribute("aria-current", "true");
  await card.click();
  await expect(page.getByText("Gerenciar disponibilidade", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Roteiro da persona" })).toHaveCount(0);
  expect(reads).toEqual([]);
});

test("guia em Bases ignora leitura atrasada sem exigir nova atualização da persona atual", async ({
  page,
}) => {
  await fixture(page);
  await page.getByRole("link", { name: "Bases", exact: true }).click();
  const guide = page.getByRole("region", { name: "Guia passo a passo" });
  const next = guide.getByRole("link", { name: "Continuar: Abrir bases" });
  await expect(next).toBeVisible();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const path = "/personas/ui-persona/progresso";
  await page.route("**" + path, async (route) => {
    await held;
    await route.fulfill({ json: { checkedAt: new Date().toISOString(), steps: [] } });
  });
  const started = page.waitForRequest((request) => request.url().endsWith(path));
  const aborted = page.waitForEvent("requestfailed", (request) => request.url().endsWith(path));
  await guide.getByRole("button", { name: "Atualizar guia" }).click();
  await started;
  const second = page.waitForResponse((response) =>
    response.url().endsWith("/personas/second-persona/progresso"),
  );
  await page.getByRole("combobox", { name: "Persona", exact: true }).selectOption("second-persona");
  await second;
  await expect(guide).toHaveAttribute("aria-busy", "false");
  await expect(next).toBeVisible();
  release();
  await aborted;
  await expect(guide.getByRole("alert")).toHaveCount(0);
  await expect(next).toBeVisible();
  await expect(guide).not.toContainText("Nenhum passo pendente");
});

test("atalhos e filtros de acesso preservam a edição e levam o foco ao destino", async ({
  page,
}) => {
  await fixture(page);
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const form = page.getByRole("form", { name: "Editar token", exact: true });
  await expect(form.getByRole("heading", { name: "Editar A", exact: true })).toBeFocused();
  const name = form.getByLabel("Nome do consumidor", { exact: true });
  await name.fill("Edição preservada");
  const sections = page.getByRole("tablist", { name: "Seções de tokens e conexões", exact: true });
  await sections.getByRole("tab", { name: "Copiar e usar token", exact: true }).click();
  await expect(page.locator("#access-connect")).toBeFocused();
  await sections.getByRole("tab", { name: "Tokens cadastrados", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Gerenciar tokens", exact: true })).toBeFocused();
  await expect(name).toHaveValue("Edição preservada");
  await page.getByLabel("Buscar tokens", { exact: true }).fill("inexistente");
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Limpar filtros", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toBeVisible();
  await expect(name).toHaveValue("Edição preservada");
});

test("revogar B preserva a edição não salva de A e a proteção de navegação", async ({ page }) => {
  const state = await fixture(page);
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const name = page
    .getByRole("form", { name: "Editar token", exact: true })
    .getByLabel("Nome do consumidor", { exact: true });
  await name.fill("Edição preservada");
  await page.getByRole("button", { name: "Revogar B", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirmar revogação", exact: true })
    .click();
  await expect(page.getByText("Token revogado.", { exact: true })).toBeVisible();
  await expect(name).toHaveValue("Edição preservada");
  expect(state.revocations).toEqual(["/api/admin/personas/ui-persona/tokens/token-1/revogar"]);
  await page.getByRole("link", { name: "Personas", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Continuar editando", exact: true }).click();
  await expect(name).toHaveValue("Edição preservada");
});

test("validação obrigatória aparece junto ao campo e corrige sem apagar o formulário", async ({
  page,
}) => {
  await fixture(page);
  await page.getByRole("link", { name: "Personas", exact: true }).click();
  await page.getByText("Criar uma persona", { exact: true }).click();
  const form = page.getByRole("form", { name: "Criar persona", exact: true });
  const name = form.getByLabel("Nome", { exact: true });
  await name.fill("Persona preservada");
  await form.getByRole("button", { name: "Criar persona", exact: true }).click();
  const specialty = form.getByLabel("Especialidade", { exact: true });
  await expect(specialty).toHaveAttribute("aria-invalid", "true");
  await expect(specialty).toBeFocused();
  await expect(form.getByText("Preencha este campo obrigatório.", { exact: true })).toBeVisible();
  await expect(name).toHaveValue("Persona preservada");
  await specialty.fill("Atendimento");
  await expect(form.locator(".field-error")).toHaveCount(0);
  await expect(specialty).not.toHaveAttribute("aria-invalid", "true");
});

test("resposta lenta mantém feedback e não permite segunda revogação", async ({ page }) => {
  const state = await fixture(page);
  let release!: () => void;
  state.holdRevocation = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();

  const revoke = page.getByRole("button", { name: "Revogar B", exact: true });
  await revoke.click();
  await expect(page.getByRole("dialog")).toContainText("conexões OAuth derivadas");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirmar revogação", exact: true })
    .click();
  try {
    await expect(revoke).toBeDisabled();
    await expect(page.getByText(/Processando solicitação/)).toBeVisible();
    await revoke.dispatchEvent("click");
    await revoke.dispatchEvent("click");
    await expect.poll(() => state.revocations.length).toBe(1);
  } finally {
    release();
  }
  await expect(page.getByText("Token revogado.", { exact: true })).toBeVisible();
});

test("sessão expirada durante leitura remove a área autenticada", async ({ page }) => {
  const state = await fixture(page);
  state.expired = true;
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "Gerenciar tokens", exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByLabel("Senha", { exact: true })).toHaveValue("");
  await expect(
    page.getByText(
      "Sua sessão terminou. Entre novamente. Os registros já salvos permanecem. Após entrar, confira a última ação antes de reenviar; alterações não salvas precisam ser refeitas.",
      { exact: true },
    ),
  ).toBeVisible();
});

test("sessão perdida durante gravação pede login sem repetir ação nem apagar registros", async ({
  page,
}) => {
  const state = await fixture(page);
  let attempts = 0;
  await page.route("**/tokens/token-0/editar", (route) => {
    attempts++;
    return route.fulfill({
      status: 401,
      json: {
        error: { code: "ADMIN_SESSION_EXPIRED", message: "Sessão administrativa expirada." },
      },
    });
  });
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const form = page.getByRole("form", { name: "Editar token", exact: true });
  await form.getByLabel("Nome do consumidor", { exact: true }).fill("Não gravado");
  await form.getByRole("button", { name: "Salvar token", exact: true }).click();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  await expect(page.getByLabel("Senha", { exact: true })).toHaveValue("");
  await expect(page.getByText(/Os registros já salvos permanecem/)).toBeVisible();
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption("ui-persona");
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toBeVisible();
  expect(attempts).toBe(1);
  expect(state.tokens[0]!.name).toBe("A");
  expect(state.revocations).toEqual([]);
});

test("CSRF incorreto mantém edição e sessão sem tentar novamente", async ({ page }) => {
  await fixture(page);
  let attempts = 0;
  await page.route("**/tokens/token-0/editar", (route) => {
    attempts++;
    return route.fulfill({
      status: 403,
      json: { error: { code: "AUTHORIZATION_DENIED", message: "CSRF inválido." } },
    });
  });
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const form = page.getByRole("form", { name: "Editar token", exact: true });
  await form.getByLabel("Nome do consumidor", { exact: true }).fill("Edição preservada");
  await form.getByRole("button", { name: "Salvar token", exact: true }).click();
  await expect(page.getByText("CSRF inválido.", { exact: true })).toBeVisible();
  await expect(form.getByLabel("Nome do consumidor", { exact: true })).toHaveValue(
    "Edição preservada",
  );
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toHaveCount(0);
  expect(attempts).toBe(1);
});

test("recusa de tamanho mostra atendimento e conserva edição sem reenviar", async ({ page }) => {
  await fixture(page);
  let attempts = 0;
  const requestId = "11111111-1111-4111-8111-111111111111";
  await page.route("**/tokens/token-0/editar", (route) => {
    attempts++;
    return route.fulfill({
      status: 413,
      headers: { "X-Request-ID": requestId },
      json: { error: { code: "REQUEST_TOO_LARGE", message: "Seleção excede limite." } },
    });
  });
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const form = page.getByRole("form", { name: "Editar token", exact: true });
  await form.getByLabel("Nome do consumidor", { exact: true }).fill("Edição preservada");
  await expect(form.getByRole("region", { name: "Tamanho das permissões" })).toContainText(
    "Delegação:",
  );
  await form.getByRole("button", { name: "Salvar token", exact: true }).click();
  await expect(
    page.getByText(`Seleção excede limite. Código de atendimento: ${requestId}.`, { exact: true }),
  ).toBeVisible();
  await expect(form.getByLabel("Nome do consumidor", { exact: true })).toHaveValue(
    "Edição preservada",
  );
  expect(attempts).toBe(1);
});

test("editor bloqueia salvar e rotacionar acima do teto sem perder rascunho", async ({ page }) => {
  const state = await fixture(page);
  const permissions = {
    sourceIds: [],
    externalOperationIds: [],
    administrative: [],
    skills: [
      {
        skillId: "synthetic",
        effects: ["select"],
        requireHumanApproval: false,
        capabilities: Array.from({ length: 1400 }, (_, index) => `cap-${index}-${"a".repeat(390)}`),
      },
    ],
  };
  Object.assign(state.tokens[0]!, { permissions, delegation: permissions });
  let attempts = 0;
  await page.route("**/tokens/token-0/*", async (route) => {
    attempts++;
    await route.fulfill({ json: {} });
  });
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const form = page.getByRole("form", { name: "Editar token", exact: true });
  await form.getByLabel("Nome do consumidor", { exact: true }).fill("Edição grande preservada");
  await expect(form.getByRole("button", { name: "Salvar token", exact: true })).toBeDisabled();
  await expect(form.getByRole("button", { name: "Gerar novo token", exact: true })).toBeDisabled();
  await expect(form.getByRole("region", { name: "Tamanho das permissões" })).toContainText(
    "ultrapassa",
  );
  await form.getByLabel("Nome do consumidor", { exact: true }).press("Enter");
  await expect(form.getByLabel("Nome do consumidor", { exact: true })).toHaveValue(
    "Edição grande preservada",
  );
  expect(attempts).toBe(0);
});

test("falha ao salvar conserva a edição do token", async ({ page }) => {
  await fixture(page);
  await page.route("**/tokens/token-0/editar", (route) =>
    route.fulfill({
      status: 409,
      json: { error: { code: "CONFLICT", message: "Cadastro mudou; confira a versão." } },
    }),
  );
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const form = page.getByRole("form", { name: "Editar token", exact: true });
  const name = form.getByLabel("Nome do consumidor", { exact: true });
  await name.fill("Alteração preservada após erro");
  await form.getByRole("button", { name: "Salvar token", exact: true }).click();
  await expect(page.getByText("Cadastro mudou; confira a versão.", { exact: true })).toBeVisible();
  await expect(name).toHaveValue("Alteração preservada após erro");
  await expect(form.getByRole("button", { name: "Salvar token", exact: true })).toBeEnabled();
});

test("roteiro destaca o próximo passo e ignora resposta da persona anterior", async ({ page }) => {
  await fixture(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  await page.route("**/personas/ui-persona/progresso", async (route) => {
    started = true;
    await held;
    await route.fulfill({
      json: {
        checkedAt: new Date().toISOString(),
        steps: [
          {
            id: "old",
            label: "Resposta antiga",
            state: "pendente",
            reason: "Não deve aparecer",
            area: "sources",
            action: "Antigo",
          },
        ],
      },
    });
  });
  await page.getByRole("link", { name: "Visão geral", exact: true }).click();
  await page.getByRole("button", { name: "Atualizar roteiro", exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await expect(page.getByText("Conferindo os próximos passos…", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption("second-persona");
  const next = page
    .getByRole("region", { name: "Roteiro da persona", exact: true })
    .getByRole("complementary", { name: "Próximo passo recomendado", exact: true });
  await expect(
    next.getByRole("link", { name: "Continuar: Abrir bases", exact: true }),
  ).toBeVisible();
  release();
  // Let a new read settle after delivering the discarded response.
  await page.getByRole("button", { name: "Atualizar roteiro", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Roteiro da persona", exact: true }),
  ).toHaveAttribute("aria-busy", "false");
  await expect(page.getByText("Resposta antiga", { exact: false })).toHaveCount(0);
});

test("diálogo preserva foco e console cabe em tela de celular", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  // On narrow screens navigation remains explicitly expandable.
  await page.locator(".mobile-menu").click();
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  await page
    .getByRole("form", { name: "Editar token", exact: true })
    .getByLabel("Nome do consumidor", { exact: true })
    .fill("Alterado");
  await page.locator(".mobile-menu").click();
  const link = page.getByRole("link", { name: "Personas", exact: true });
  await link.click();
  await expect(page.getByRole("button", { name: "Continuar editando", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(link).toBeFocused();
  expect(
    await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth"),
  ).toBe(true);
});

test("falha OAuth termina carregamento e permite nova tentativa explícita", async ({ page }) => {
  const state = await fixture(page);
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("tab", { name: "Conectar no ChatGPT", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Conexão ChatGPT", exact: true });
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel).toHaveAttribute("aria-busy", "false");
  await expect(
    panel.getByText("Conferindo disponibilidade do OAuth…", { exact: true }),
  ).toHaveCount(0);
  state.oauthFails = false;
  await panel.getByRole("button", { name: "Tentar novamente", exact: true }).click();
  await expect(panel.getByText(/OAuth indisponível neste ambiente/)).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("falha de listagem não afirma ausência e recuperação mostra tokens existentes", async ({
  page,
}) => {
  const state = await fixture(page);
  state.tokensFail = true;
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await expect(page.getByText("Lista indisponível na fixture.", { exact: true })).toBeVisible();
  await expect(page.getByText(/Nenhum token emitido para esta persona/)).toHaveCount(0);
  state.tokensFail = false;
  await page.getByRole("button", { name: "Atualizar lista de tokens", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toBeVisible();
});

test("buscas preservam a persona selecionada e a edição de token fora dos resultados", async ({
  page,
}) => {
  await fixture(page);
  await page.getByRole("searchbox", { name: "Buscar personas", exact: true }).fill("segunda");
  const persona = page.getByRole("combobox", { name: /^Persona/ });
  await expect(persona).toHaveValue("ui-persona");
  await expect(persona.getByRole("option", { name: "Segunda persona", exact: true })).toHaveCount(
    1,
  );
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  const name = page
    .getByRole("form", { name: "Editar token", exact: true })
    .getByLabel("Nome do consumidor", { exact: true });
  await name.fill("Não descartar");
  const search = page.getByRole("searchbox", { name: "Buscar tokens", exact: true });
  await search.fill("B");
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar B", exact: true })).toBeVisible();
  await expect(name).toHaveValue("Não descartar");
  await page
    .getByRole("combobox", { name: "Situação dos tokens", exact: true })
    .selectOption("revogados");
  await expect(page.getByText(/Nenhum token corresponde aos filtros/)).toBeVisible();
  await page
    .getByRole("combobox", { name: "Situação dos tokens", exact: true })
    .selectOption("todos");
  await page.getByRole("button", { name: "Limpar buscar tokens", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toBeVisible();
  await expect(name).toHaveValue("Não descartar");
});

test("catálogo é carregado sob demanda e falha de download é explicada", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.route("**/assets/SharedKnowledgePanel-*.js", (route) => route.abort());
  await fixture(page);
  expect(requests.some((url) => /SharedKnowledgePanel-.*\.js/.test(url))).toBe(false);
  await page.getByRole("link", { name: "Catálogo compartilhado", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Não foi possível carregar esta área" }),
  ).toBeVisible();
  expect(requests.some((url) => /SharedKnowledgePanel-.*\.js/.test(url))).toBe(true);
});

test("conteúdo tem acesso por teclado, semântica acessível e reflow a 200%", async ({ page }) => {
  // 640 CSS px represent a 1280 px viewport at 200% browser zoom; also enlarge text.
  await page.setViewportSize({ width: 640, height: 450 });
  await fixture(page);
  await page.evaluate("document.documentElement.style.fontSize = '200%'");
  const skip = page.getByRole("link", { name: "Pular para o conteúdo", exact: true });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#console-content")).toBeFocused();
  await expect(page).toHaveTitle("Personas — Se7e");
  await expect(page.getByRole("combobox", { name: /^Persona/ })).toHaveAccessibleName("Persona");
  await page.getByText("Ajuda: entenda os termos", { exact: true }).click();
  await expect(page.getByText("O token é uma chave de acesso.", { exact: false })).toBeVisible();
  expect(
    await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth"),
  ).toBe(true);
  // A wider fallback font must not turn enlarged navigation/header text into
  // horizontal scrolling on Linux runners with different installed fonts.
  await page.evaluate("document.documentElement.style.fontFamily = 'monospace'");
  expect(
    await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth"),
  ).toBe(true);
  await page.getByRole("link", { name: "Bases", exact: true }).click();
  await expect(page).toHaveTitle("Bases — Se7e");
  await expect(page.getByText(/Nenhuma base conectada/)).toBeVisible();
});

test("emissão sob demanda preserva rascunho e resume permissões", async ({ page }) => {
  await fixture(page);
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  const form = page.getByRole("form", { name: "Emitir token", exact: true });
  await expect(form).toBeHidden();
  await page.getByRole("tab", { name: "Novo token", exact: true }).click();
  await form.getByLabel("Nome do consumidor", { exact: true }).fill("Novo consumidor");
  await form.locator("summary").filter({ hasText: "Administração e delegação" }).click();
  await form
    .getByLabel("Administrar tokens dentro dos limites de delegação", { exact: true })
    .check();
  const summary = form.getByRole("region", { name: "Resumo das permissões" });
  await expect(summary).toContainText("Administrar tokens dentro dos limites de delegação");
  await expect(summary).toContainText("Nenhuma base selecionada");
  await page.getByRole("button", { name: "Recolher formulário", exact: true }).click();
  await expect(form).toBeHidden();
  await page.getByRole("tab", { name: "Novo token", exact: true }).click();
  await expect(form.getByLabel("Nome do consumidor", { exact: true })).toHaveValue(
    "Novo consumidor",
  );
});

test("validade tem filtros próprios e cancelar confirmação preserva o token", async ({ page }) => {
  const state = await fixture(page);
  Object.assign(state.tokens[0]!, { expiresAt: new Date(Date.now() + 86400000).toISOString() });
  Object.assign(state.tokens[1]!, { expiresAt: new Date(Date.now() - 86400000).toISOString() });
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Situação dos tokens", exact: true })
    .selectOption("vence_em_breve");
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar B", exact: true })).toHaveCount(0);
  const revoke = page.getByRole("button", { name: "Revogar A", exact: true });
  await revoke.click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Cancelar", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(revoke).toBeFocused();
  expect(state.revocations).toHaveLength(0);
  await page
    .getByRole("combobox", { name: "Situação dos tokens", exact: true })
    .selectOption("expirado");
  await expect(page.getByRole("button", { name: "Editar B", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar A", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Editar B", exact: true }).click();
  await page.getByRole("button", { name: "Gerar novo token", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("invalidados imediatamente");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(page.getByRole("form", { name: "Editar token", exact: true })).toBeVisible();
});

test("conexão destaca cliente e token e mantém identificadores nos detalhes", async ({ page }) => {
  await fixture(page);
  await page.route("**/oauth-connections", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "connection-fixture",
            health: {
              lastRefreshedAt: null,
              accessExpiresAt: null,
              tokenExpiresAt: null,
              reason: "available",
            },
            tokenId: "token-0",
            tokenName: "Token financeiro",
            clientId: "https://chatgpt.com/connector/client.json",
            createdAt: null,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            revokedAt: null,
            state: "vigente_localmente",
            permissions: {
              sourceIds: [],
              skills: [],
              externalOperationIds: [],
              administrative: [],
            },
            fingerprint: "fixture",
          },
        ],
        nextCursor: null,
        remoteAuthority: "nao_verificado",
      },
    }),
  );
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("tab", { name: "Conexões e delegação", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Conexões OAuth da persona", exact: true });
  await panel.getByRole("button", { name: "Atualizar conexões OAuth", exact: true }).click();
  await expect(panel.getByText("chatgpt.com", { exact: true })).toBeVisible();
  await expect(panel.getByText("Token financeiro", { exact: true })).toBeVisible();
  await panel.getByText("Saúde da conexão", { exact: true }).click();
  await expect(panel.getByText("Última renovação: Não registrada", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("Token originador: Sem data de expiração", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText("Consentimento local disponível", { exact: true })).toBeVisible();
  await expect(panel.getByText("ID da conexão: connection-fixture", { exact: true })).toBeHidden();
  await panel.getByText("Identificação da conexão", { exact: true }).click();
  await expect(panel.getByText("ID da conexão: connection-fixture", { exact: true })).toBeVisible();
  await panel
    .getByRole("button", { name: "Revisar revogação connection-fixture", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Confirmar revogação da conexão", exact: true }),
  ).toBeDisabled();
});

test("rotação confirmada abre cópia e troca de persona descarta o segredo", async ({ page }) => {
  await fixture(page);
  let rotations = 0;
  await page.route("**/tokens/token-0/rotacionar", async (route) => {
    rotations++;
    await route.fulfill({ json: { bearer: "synthetic-rotated-token" } });
  });
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("button", { name: "Editar A", exact: true }).click();
  await page.getByRole("button", { name: "Gerar novo token", exact: true }).click();
  expect(rotations).toBe(0);
  await page.getByRole("button", { name: "Gerar e invalidar o anterior", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Token gerado — copie e guarde agora" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Token para conectar o cliente ou testar", { exact: true }),
  ).toHaveValue("synthetic-rotated-token");
  expect(rotations).toBe(1);
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption("second-persona");
  await page.getByRole("tab", { name: "Copiar e usar token", exact: true }).click();
  await expect(page.getByText("Nenhum token disponível para copiar nesta sessão.")).toBeVisible();
});
