import { expect, test, type Page } from "@playwright/test";

const agentId = "12000000-0000-4000-8000-000000000001";
const ownerId = "12000000-0000-4000-8000-000000000002";
const newOwnerId = "12000000-0000-4000-8000-000000000003";
const ticket = "12000000-0000-4000-8000-000000000004";
const expiresAt = () => new Date(Date.now() + 600000).toISOString();
const revision = "9".repeat(64);
const agent = { id: agentId, label: "Depósito", revision, status: "inactive", ownerId };
const user = { id: newOwnerId, label: "teste@example.test", revision, status: "active" };

async function login(page: Page, admin = true) {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const resources: Record<string, unknown> = {
      "/api/gestao/disponibilidade": {
        available: true,
        ownerTokens: true,
        ownerReadOnly: true,
        ownerPrepareDecision: true,
      },
      "/api/gestao/login": {
        csrfToken: "fixture",
        expiresAt: expiresAt(),
        profile: "gestao",
        capabilities: ["F01", "F02", "F03", "F04", ...(admin ? ["F09"] : [])],
        admin,
        actor: {
          kind: "user",
          id: ownerId,
          displayName: "Gestão",
          emailMasked: "t***@example.test",
          role: admin ? "admin" : "owner",
          status: "active",
        },
      },
      "/api/gestao/pedidos": { items: [], complete: true, nextCursor: null },
      "/api/gestao/catalogo": {
        scope: "personal",
        items: [{ agentId, name: "Depósito", status: "active" }],
        page: 1,
        total: 1,
      },
    };
    return route.fulfill({ json: resources[path] ?? {} });
  });
  await page.goto("/app");
  await page.getByRole("radio", { name: /Gestão do servidor/ }).check();
  await expect(
    page.getByText(/A administração global exige o papel de administrador no Hub/),
  ).toBeVisible();
  await page.getByLabel("E-mail", { exact: true }).fill("gestao@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("link", { name: "Meu perfil" })).toBeVisible();
  await expect(page.locator(".acting-context")).toContainText(
    admin ? "Administrador do Hub" : "Proprietário",
  );
  await expect(page.locator(".acting-context")).not.toContainText("Gestão do servidor · Gestão");
}

test("F09 alinha os botões com os campos e empilha os filtros no celular", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "Administração global", exact: true }).click();
  const kind = page.getByRole("combobox", { name: "Consultar", exact: true });
  const search = page.getByRole("searchbox");
  const lookup = page.getByRole("button", { name: "Buscar registros" });
  const code = page.getByLabel("Código de revisão gerado pela IA");
  const review = page.getByRole("button", { name: "Revisar proposta da IA" });
  await expect(lookup).toBeVisible();
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const section of ["registrations", "audit"]) {
      await kind.selectOption(section);
      for (const [field, action] of [
        [kind, lookup],
        [search, lookup],
        [code, review],
      ] as const) {
        const a = await field.boundingBox();
        const b = await action.boundingBox();
        expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(a!.height - b!.height)).toBeLessThanOrEqual(1);
      }
    }
  }
  await page.setViewportSize({ width: 360, height: 800 });
  const input = await search.boundingBox();
  const button = await lookup.boundingBox();
  expect(button!.y).toBeGreaterThan(input!.y + input!.height);
  expect(button!.x).toEqual(input!.x);
  expect(
    await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth"),
  ).toBe(true);
});

test("F09 emite token com as sete operações somente após selecionar as leituras", async ({
  page,
}) => {
  await login(page);
  const issued: unknown[] = [];
  await page.route("**/api/gestao/global/diretorio?*", (route) =>
    route.fulfill({
      json: { items: [agent], page: 1, pageSize: 20, total: 1 },
    }),
  );
  await page.route("**/api/gestao/tokens", (route) => {
    issued.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { tokenId: ticket, bearer: "somente-fixture" } });
  });
  await page.getByRole("link", { name: "Administração global", exact: true }).click();
  await page.getByRole("combobox", { name: "Consultar", exact: true }).selectOption("agents");
  await page.getByRole("button", { name: "Buscar registros" }).click();
  await page.getByRole("checkbox", { name: /Incluir na conexão de IA.*Depósito/ }).check();
  await page.getByText("Conexão global de IA · 1 agente selecionado").click();
  await page.getByLabel("Nome da conexão").fill("Admin de teste");
  await page.getByLabel("Validade local").fill("2099-01-01T10:00");
  const permission = (name: RegExp) => page.getByRole("checkbox", { name });
  await expect(permission(/Preparar transferência/)).toBeDisabled();
  await expect(permission(/Preparar revogação de uma inscrição/)).toBeDisabled();
  for (const label of [
    /Consultar usuários/,
    /Consultar metadados de auditoria/,
    /Consultar inscrições de notificações/,
    /Preparar aprovação ou recusa/,
    /Preparar transferência/,
    /Preparar reativação de agentes/,
    /Preparar revogação de uma inscrição/,
  ]) {
    await permission(label).check();
  }
  const send = page.getByRole("button", { name: "Emitir token global" });
  await permission(/Consultar usuários/).uncheck();
  await expect(send).toBeDisabled();
  await permission(/Consultar usuários/).check();
  await send.click();
  await expect(page.getByLabel(/Copie agora para configurar/)).toBeFocused();
  expect(issued).toEqual([
    expect.objectContaining({
      agentIds: [agentId],
      actions: expect.arrayContaining([
        "consultar_diretorio_global",
        "consultar_auditoria_global",
        "listar_dispositivos_globais",
        "preparar_decisao_cadastro",
        "preparar_reativacao_agente",
        "preparar_transferencia_agente",
        "preparar_revogacao_dispositivo",
      ]),
    }),
  ]);
  expect((issued[0] as { actions: string[] }).actions).toHaveLength(7);
});

test("F09 transfere só após conferir o titular e não reenvia em resposta perdida", async ({
  page,
}) => {
  await login(page);
  const writes: unknown[] = [];
  const change = { kind: "transfer", agentId, newOwnerId, revision };
  await page.route("**/api/gestao/global/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/diretorio")) {
      const items = url.searchParams.get("kind") === "agents" ? [agent] : [user];
      return route.fulfill({ json: { items, total: 1, page: 1, pageSize: 20 } });
    }
    writes.push(route.request().postDataJSON());
    if (url.pathname.endsWith("/previa"))
      return route.fulfill({
        json: { ticket, change, impact: { target: agent, newOwner: user }, expiresAt: expiresAt() },
      });
    return route.abort();
  });
  await page.getByRole("link", { name: "Administração global", exact: true }).click();
  await page.getByRole("combobox", { name: "Consultar", exact: true }).selectOption("agents");
  await page.getByRole("button", { name: "Buscar registros" }).click();
  await page.getByRole("button", { name: "Transferir agente" }).click();
  await page.getByLabel("E-mail ou ID do novo titular").fill(user.label);
  await page.getByRole("button", { name: "Buscar titular" }).click();
  await page.getByRole("button", { name: "Revisar transferência" }).click();
  const review = page.getByRole("dialog", { name: "Revisar alteração global" });
  await expect(review).toContainText(user.label);
  await expect(review).toContainText(ownerId);
  await expect(review).toContainText("revoga os vínculos");
  expect(writes).toEqual([change]);
  await review.getByRole("button", { name: "Cancelar" }).click();
  await page.getByLabel("Código de revisão gerado pela IA").fill("codigo");
  await page.getByRole("button", { name: "Revisar proposta da IA" }).click();
  await review.getByRole("button", { name: "Confirmar alteração global" }).click();
  await expect(page.getByText(/Resultado incerto. Confira o estado atual/)).toBeVisible();
  await expect(page.getByText(/Resultado incerto. Confira o estado atual/)).toBeFocused();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Transferir agente" })).toHaveCount(0);
  expect(writes).toEqual([change, { review: "codigo" }, { ticket, confirmed: true }]);
});

test("F09 no celular distingue auditoria, inscrições e cadastros sem autorizar efeitos", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("link", { name: "Meu perfil" }).click();
  await page.getByRole("link", { name: "Abrir administração global" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const updated = expiresAt();
  const rows = {
    diretorio: { ...user, status: "pending" },
    dispositivos: { id: agentId, ownerId, label: ownerId, revision: updated, status: "subscribed" },
    auditoria: {
      id: ticket,
      ownerId,
      agentId,
      label: "agent.reactivated",
      revision: updated,
      status: "admin",
    },
  };
  const previews: unknown[] = [];
  await page.route("**/api/gestao/global/**", (route) => {
    const url = new URL(route.request().url());
    const name = url.pathname.split("/").at(-1);
    if (
      name === "diretorio" &&
      url.searchParams.get("kind") === "users" &&
      url.searchParams.get("search") === user.label
    )
      return route.fulfill({ json: { items: [user], page: 1, total: 1, pageSize: 20 } });
    if (
      name === "diretorio" &&
      url.searchParams.get("kind") === "clients" &&
      url.searchParams.get("search") === ticket
    )
      return route.fulfill({
        json: { items: [{ ...user, id: ticket, ownerId }], page: 1, total: 1, pageSize: 20 },
      });
    if (name === "previa") {
      const change = route.request().postDataJSON();
      previews.push(change);
      const target = change.kind === "registration" ? rows.diretorio : rows.dispositivos;
      return route.fulfill({
        json: { ticket, change, impact: { target }, expiresAt: expiresAt() },
      });
    }
    if (name === "diretorio" || name === "auditoria" || name === "dispositivos")
      return route.fulfill({ json: { items: [rows[name]], page: 1, total: 1, pageSize: 20 } });
    throw new Error("Chamada inesperada.");
  });
  const lookup = page.getByRole("button", { name: "Buscar registros" });
  const section = page.getByRole("combobox", { name: "Consultar", exact: true });
  await lookup.click();
  await page.getByRole("button", { name: "Revisar aprovação" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Aprovar o cadastro de");
  await dialog.getByText("Cancelar", { exact: true }).click();
  await section.selectOption("users");
  await page.getByLabel("E-mail ou ID do usuário", { exact: true }).fill(user.label);
  await lookup.click();
  await expect(page.getByText("ID do usuário · " + newOwnerId)).toBeVisible();
  await section.selectOption("clients");
  await expect(page.getByText("ID do usuário · " + newOwnerId)).toHaveCount(0);
  const clientFilter = page.getByLabel("Nome, e-mail ou ID do cliente", { exact: true });
  await expect(clientFilter).toHaveValue("");
  await clientFilter.fill(ticket);
  await lookup.click();
  await expect(page.getByText("ID do cliente · " + ticket)).toBeVisible();
  await expect(page.getByText("Titular · " + ownerId)).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver agentes e acesso do usuário" })).toHaveCount(
    0,
  );
  await section.selectOption("audit");
  await lookup.click();
  await expect(page.getByText("agent.reactivated", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Revisar aprovação" })).toHaveCount(0);
  await section.selectOption("devices");
  const device = page.getByLabel("ID da instalação ou do cliente");
  await device.fill("incompleto");
  await lookup.click();
  await expect(page.getByRole("alert")).toContainText("Informe o ID completo");
  await device.clear();
  await lookup.click();
  await page.getByRole("button", { name: "Revisar revogação de notificações" }).click();
  await expect(dialog).toContainText(ownerId);
  await expect(dialog).toContainText("avisos pendentes");
  expect(
    await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth"),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(previews).toEqual([
    { kind: "registration", userId: newOwnerId, decision: "approve", revision },
    { kind: "revokeDevice", clientId: ownerId, installationId: agentId, revision: updated },
  ]);
});

test("F09 só autoriza consultas da IA na sessão após consentimento e permite encerrá-las", async ({
  page,
}) => {
  await login(page);
  const writes: unknown[] = [];
  let directoryUntil: string | null = null;
  await page.route("**/api/gestao/tokens", (route) =>
    route.fulfill({
      json: {
        tokens: [
          {
            name: "Diretório",
            tokenId: ticket,
            expiresAt: expiresAt(),
            revokedAt: null,
            authorizationVersion: 3,
            actions: ["consultar_diretorio_global", "preparar_transferencia_agente"],
            agentIds: [agentId],
            directoryUntil,
          },
        ],
      },
    }),
  );
  await page.route("**/api/gestao/tokens/*/diretorio", (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    directoryUntil = body.enabled ? expiresAt() : null;
    return route.fulfill({ json: { directoryUntil } });
  });
  await page.getByRole("link", { name: "Tokens e conexões" }).click();
  await expect(
    page
      .getByText(/Para criar uma conexão global/)
      .getByRole("link", { name: "Administração global" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Tokens cadastrados" }).click();
  const list = page.locator("#access-token-list");
  await list.getByRole("button", { name: "Autorizar IA nesta sessão" }).click();
  expect(writes).toEqual([]);
  await list.getByRole("button", { name: "Confirmar autorização temporária" }).click();
  await expect(list).toContainText("Prazo desta autorização");
  await list.getByRole("button", { name: "Encerrar autorização temporária" }).click();
  await expect(list.getByRole("button", { name: "Autorizar IA nesta sessão" })).toBeVisible();
  expect(writes).toEqual([
    { enabled: true, expectedVersion: 3 },
    { enabled: false, expectedVersion: 3 },
  ]);
  await page.clock.install();
  directoryUntil = new Date(Date.now() + 60000).toISOString();
  await list.getByRole("button", { name: "Atualizar lista" }).click();
  await expect(list).toContainText("Prazo desta autorização");
  await page.clock.fastForward(61000);
  await expect(list).toContainText("Autorização temporária expirada");
  await expect(list.getByRole("button", { name: "Autorizar IA nesta sessão" })).toBeVisible();
  await expect(list.getByRole("button", { name: "Encerrar autorização temporária" })).toHaveCount(
    0,
  );
  expect(writes).toHaveLength(2);
});

test("F09 fica fora do menu e do acesso direto do proprietário comum", async ({ page }) => {
  await login(page, false);
  await expect(page.getByRole("link", { name: /Administração global/i })).toHaveCount(0);
  await page.goto(new URL("#/gestao-global", page.url()).href);
  await expect(page).toHaveURL(/#\/inbox$/);
  await expect(page.getByRole("button", { name: "Buscar registros" })).toHaveCount(0);
  await page.getByRole("link", { name: "Tokens e conexões" }).click();
  await expect(page.getByText(/As ferramentas globais da IA exigem/)).toBeVisible();
  await page.getByRole("link", { name: "Conferir meu acesso" }).click();
  const profile = page.getByRole("region", { name: "Meu perfil" });
  await expect(profile).toContainText("Proprietário");
  await expect(profile).toContainText("Ativa");
  await expect(profile).toContainText("exigem uma conta de administrador do Hub");
  await expect(profile).not.toContainText("owner");
});

test("F09 revisa reativação e recusa pelo diretório sem repetir a confirmação", async ({
  page,
}) => {
  await login(page);
  const writes: unknown[] = [];
  const pending = { ...user, status: "pending" };
  await page.route("**/api/gestao/global/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/diretorio")) {
      const target = url.searchParams.get("kind") === "agents" ? agent : pending;
      return route.fulfill({ json: { items: [target], total: 1, page: 1, pageSize: 20 } });
    }
    const change = route.request().postDataJSON();
    writes.push(change);
    if (url.pathname.endsWith("/previa"))
      return route.fulfill({
        json: {
          ticket,
          change,
          impact: { target: change.kind === "reactivate" ? agent : pending },
          expiresAt: expiresAt(),
        },
      });
    return route.fulfill({ json: { confirmed: true } });
  });
  await page.getByRole("link", { name: "Administração global", exact: true }).click();
  const lookup = page.getByRole("button", { name: "Buscar registros" });
  await lookup.click();
  await expect(page.getByText("1 registro · Página 1 de 1")).toBeFocused();
  await page.getByRole("button", { name: "Revisar recusa" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Recusar o cadastro de");
  await dialog.getByText("Cancelar", { exact: true }).click();
  await page.getByRole("combobox", { name: "Consultar", exact: true }).selectOption("agents");
  await lookup.click();
  await page.getByRole("button", { name: "Revisar reativação do agente" }).click();
  await expect(dialog).toContainText("Reativar o agente Depósito");
  await expect(dialog).toContainText(ownerId);
  await dialog.getByRole("button", { name: "Confirmar alteração global" }).click();
  await expect(page.getByText(/Alteração confirmada/)).toBeFocused();
  await expect(page.getByRole("combobox", { name: "Consultar", exact: true })).toHaveValue(
    "agents",
  );
  await expect(page.getByRole("button", { name: "Revisar reativação do agente" })).toHaveCount(0);
  expect(writes).toEqual([
    { kind: "registration", userId: newOwnerId, decision: "reject", revision },
    { kind: "reactivate", agentId, revision },
    { ticket, confirmed: true },
  ]);
});
