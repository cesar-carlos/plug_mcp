import { expect, test, type Page } from "@playwright/test";

async function mockConsoleApis(page: Page, personas: readonly unknown[]): Promise<void> {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    const tokenId = "55555555-5555-4555-8555-555555555555";
    if (path === "/api/gestao/disponibilidade") {
      await route.fulfill({ json: { available: true, ownerTokens: true } });
      return;
    }
    if (path === "/api/gestao/login") {
      json = {
        profile: "management",
        actor: { id: "owner", role: "owner", status: "active", kind: "user" },
        csrfToken: "fixture",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      };
    } else if (path === "/api/gestao/tokens" && route.request().method() === "POST") {
      json = { tokenId, bearer: "secret-once-test" };
    } else if (path === "/api/gestao/tokens/" + tokenId + "/rotacionar") {
      json = { tokenId, bearer: "secret-rotated-test" };
    } else if (path === "/api/admin/login") {
      json = {
        profile: "client",
        ownerAccount: { accountRef: "owner", role: "owner", status: "active" },
        csrfToken: "fixture",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      };
    } else if (path.endsWith("/contas")) {
      json = { contas: [] };
    } else if (path === "/api/admin/personas") {
      json = { personas };
    } else if (path.endsWith("/fontes")) {
      json = { fontes: [] };
    } else if (path.endsWith("/skills")) {
      json = { skills: [] };
    } else if (path.endsWith("/integracoes/gestao") || path.endsWith("/integracoes/conexoes")) {
      json = { connections: [] };
    } else if (path.endsWith("/catalogos")) {
      json = { catalogs: [] };
    } else if (path.endsWith("/progresso")) {
      json = { steps: [], checkedAt: new Date().toISOString() };
    } else if (path.endsWith("/delegation")) {
      json = { version: 1, active: false, expiresAt: null, administrative: [] };
    } else if (path.endsWith("/oauth")) {
      json = { enabled: false };
    } else if (path.endsWith("/tokens")) {
      json = { tokens: [] };
    }
    await route.fulfill({ json });
  });
}

const fixturePersona = {
  id: "ui-persona",
  name: "UI fixture",
  specialty: "Review",
  instructions: "",
  active: true,
  authorizationVersion: 1,
};

test("titular sem persona vê o ponto de montagem da Gestão", async ({ page }) => {
  await mockConsoleApis(page, []);
  await page.goto("/app");
  await page.getByRole("radio", { name: /Gestão do servidor/ }).check();
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("#inbox-title")).toBeVisible();
  await expect(page.getByRole("link", { name: "Personas", exact: true })).toHaveCount(0);
  await page
    .locator(".console-navigation")
    .getByRole("link", { name: "Tokens e conexões", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Tokens e conexões", exact: true })).toBeVisible();
  const gestaoMount = page.locator("#gestao-management-permissions-mount");
  await expect(gestaoMount).toBeVisible();
  await expect(gestaoMount.locator("input[type=checkbox]:checked")).toHaveCount(0);
});

test("titular sem persona emite e foca Copiar e usar token com o segredo mascarado", async ({
  page,
}) => {
  await mockConsoleApis(page, []);
  await page.goto("/app");
  await page.getByRole("radio", { name: /Gestão do servidor/ }).check();
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page
    .locator(".console-navigation")
    .getByRole("link", { name: "Tokens e conexões", exact: true })
    .click();
  const gestaoMount = page.locator("#gestao-management-permissions-mount");
  await expect(gestaoMount).toBeVisible();
  await gestaoMount.getByLabel("Nome do token").fill("Gestão");
  await gestaoMount.getByRole("button", { name: "Emitir token de gestão", exact: true }).click();

  const copyTab = page.getByRole("tab", { name: "Copiar e usar token" });
  await expect(copyTab).toHaveAttribute("aria-selected", "true");
  await expect(copyTab).toBeFocused();
  const secret = page.getByLabel("Token para conectar o cliente ou testar");
  await expect(secret).toHaveAttribute("type", "password");
  await expect(secret).toHaveValue(/secret-once-/);
  await expect(page.locator("code", { hasText: /secret-once-/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copiar token", exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Novo token", exact: true }).click();
  await gestaoMount.getByRole("button", { name: "Rotacionar", exact: true }).click();
  await expect(copyTab).toHaveAttribute("aria-selected", "true");
  await expect(copyTab).toBeFocused();
  await expect(secret).toHaveAttribute("type", "password");
  await expect(secret).toHaveValue(/secret-rotated-/);
  await expect(page.getByRole("button", { name: "Copiar token", exact: true })).toBeVisible();
});

test("permissões da persona preservam o teto sem inventar segredo nem token de gestão", async ({
  page,
}) => {
  await mockConsoleApis(page, [fixturePersona]);
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption("ui-persona");
  await page.getByRole("link", { name: "Tokens e conexões", exact: true }).click();
  await page.getByRole("tab", { name: "Novo token", exact: true }).click();
  const personaMount = page.locator("#gestao-permissions-mount");
  await expect(personaMount).toBeVisible();
  await expect(personaMount.getByText("Preparar decisão", { exact: true })).toHaveCount(0);
  await expect(personaMount.locator("input[type=checkbox]:checked")).toHaveCount(0);

  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/consentimento") && response.request().method() === "POST",
  );
  await personaMount.getByRole("button", { name: "Emitir token de gestão", exact: true }).click();
  const response = await saved;
  expect(response.request().postDataJSON()).toMatchObject({ entries: [] });
  await expect(page.getByRole("tab", { name: "Novo token", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator('input[value^="secret-"]')).toHaveCount(0);
});
