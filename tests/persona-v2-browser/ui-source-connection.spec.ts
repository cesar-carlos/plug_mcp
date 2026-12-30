import { expect, test, type Page, type Route } from "@playwright/test";

const personaId = "persona";
const handoff = {
  personaId,
  personaName: "Matriz comercial",
  accountRef: "account-filial-sul",
  accountLabel: "Filial Sul",
  expectedClientId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  agentId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
  agentName: "Vendas",
  requestId: "request-vendas-sul",
  requestRevision: "rev-1",
  accessState: "approved",
  holderDistinct: true,
};
const fonte = {
  id: "source-vendas",
  name: "Vendas",
  purpose: "Consulta de vendas da filial",
  dialect: "mssql",
  database: "vendas_sul",
  environment: "produção",
  agentId: handoff.agentId,
  active: true,
  authorizationVersion: 1,
};
const preview = {
  attemptId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
  status: "preview",
  previewRef: "preview-vendas-sul",
  revision: "preview-rev-1",
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  summary: {
    accountLabel: "Filial Sul",
    agentName: "Vendas",
    database: "vendas_sul",
    dialect: "mssql",
    environment: "produção",
    purpose: "Consulta de vendas da filial",
    physicalIdentity: "identity-vendas-sul",
    clientId: handoff.expectedClientId,
  },
  similar: [],
};

async function mockConsole(
  page: Page,
  options: {
    viaAgents?: boolean;
    accessState?: string;
    verify?: (route: Route) => Promise<void>;
    commit?: (route: Route) => Promise<void>;
    attempt?: unknown;
    resumeAttemptId?: string;
  } = {},
): Promise<{ writes: string[] }> {
  const writes: string[] = [];
  const sources: (typeof fonte)[] = [];
  if (!options.viaAgents)
    await page.addInitScript(
      ({ context, resumeAttemptId }) => {
        sessionStorage.setItem("se7e:source-connection-handoff", JSON.stringify(context));
        if (resumeAttemptId) {
          sessionStorage.setItem(
            `se7e:source-connection:${context.personaId}`,
            JSON.stringify({ attemptId: resumeAttemptId }),
          );
        }
      },
      {
        context: { ...handoff, accessState: options.accessState ?? "approved" },
        resumeAttemptId: options.resumeAttemptId,
      },
    );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    if (path.endsWith("/login")) {
      await route.fulfill({
        json: {
          csrfToken: "fixture",
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          ...(options.viaAgents
            ? {
                profile: "cliente",
                actor: { id: "owner", kind: "client", status: "active" },
                ownerAccount: {
                  accountRef: "owner",
                  role: "owner",
                  status: "active",
                  displayName: "Matriz",
                },
                actingAccountRef: "owner",
              }
            : {}),
        },
      });
      return;
    }
    if (options.viaAgents && path === "/api/admin/contas") {
      await route.fulfill({
        json: {
          ownerClientId: "owner",
          contas: [
            { accountRef: handoff.accountRef, clientId: handoff.expectedClientId, active: true },
          ],
        },
      });
      return;
    }
    if (options.viaAgents && path.endsWith("/agentes")) {
      await route.fulfill({
        json: {
          agentes: [
            {
              agentId: handoff.agentId,
              displayName: handoff.agentName,
              catalogActive: true,
              accessStatus: "approved",
            },
          ],
        },
      });
      return;
    }
    if (options.viaAgents && path.endsWith("/pedidos")) {
      await route.fulfill({
        json: {
          complete: true,
          items: path.includes(handoff.accountRef)
            ? [{ ...handoff, revision: 4, status: "approved", currentAccess: true }]
            : [],
        },
      });
      return;
    }
    if (method !== "GET") {
      writes.push(path);
      if (path.endsWith("/fontes/verificar")) {
        if (options.verify) {
          await options.verify(route);
          return;
        }
        await route.fulfill({ json: preview });
        return;
      }
      if (path.endsWith("/fontes")) {
        if (options.commit) {
          await options.commit(route);
          return;
        }
        sources.push(fonte);
        await route.fulfill({
          json: {
            attemptId: preview.attemptId,
            status: "saved",
            sourceId: fonte.id,
            fonte,
          },
        });
        return;
      }
      await route.fulfill({ json: {} });
      return;
    }
    if (path === "/api/admin/personas") {
      await route.fulfill({
        json: {
          personas: [
            {
              id: personaId,
              name: "Fixture",
              specialty: "Testes",
              instructions: "",
              active: true,
              authorizationVersion: 1,
            },
          ],
        },
      });
      return;
    }
    if (path.includes("/fontes/tentativas/")) {
      await route.fulfill({
        json: options.attempt ?? {
          attemptId: preview.attemptId,
          status: "saved",
          sourceId: fonte.id,
          fonte,
        },
      });
      return;
    }
    if (path.endsWith("/fontes")) {
      await route.fulfill({ json: { fontes: sources } });
      return;
    }
    if (path.endsWith("/skills")) await route.fulfill({ json: { skills: [] } });
    else if (path.endsWith("/tokens")) await route.fulfill({ json: { tokens: [] } });
    else if (path.endsWith("/catalogos")) await route.fulfill({ json: { catalogs: [] } });
    else if (path.endsWith("/oauth")) await route.fulfill({ json: { enabled: false } });
    else if (path.endsWith("/progresso"))
      await route.fulfill({
        json: { steps: [], skills: [], sources: [], currentAvailabilityVerified: false },
      });
    else await route.fulfill({ json: {} });
  });
  return { writes };
}

async function openAssistant(page: Page): Promise<void> {
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption(personaId);
  await page.getByRole("link", { name: "Bases", exact: true }).click();
  await page.getByText("Adicionar uma base", { exact: true }).click();
}

test("assistente conecta a Filial Sul, mostra prévia e oferece treinamento sem publicar", async ({
  page,
}) => {
  const { writes } = await mockConsole(page);
  await openAssistant(page);
  await expect(page.getByRole("heading", { name: "Confirmar a conta da fonte" })).toBeVisible();
  await expect(page.getByText("Agente", { exact: true })).toBeVisible();
  await expect(page.getByText("Vendas", { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel("AGENT_ID")).toHaveCount(0);
  await page.getByRole("button", { name: "Titular de Filial Sul" }).click();
  const holder = page.getByRole("form", { name: "Entrada protegida do titular da fonte" });
  await holder.getByLabel("Nome da base").fill("Vendas");
  await holder.getByLabel("Para que essa base será usada?").fill("Consulta de vendas da filial");
  await holder.getByLabel("Ambiente").selectOption("produção");
  await holder.getByLabel("E-mail do titular da fonte").fill("sul@example.test");
  await holder.getByLabel("Senha do titular da fonte").fill("segredo");
  await holder.getByLabel("Token técnico da base").fill("token-tecnico");
  await holder.getByRole("button", { name: "Verificar acesso e identidade" }).click();
  await expect(holder.getByLabel("Token técnico da base")).toHaveValue("");
  await page.getByRole("button", { name: "Responsável da persona" }).click();
  await expect(page.getByRole("heading", { name: "Revisar cadastro" })).toBeVisible();
  const previewRegion = page.getByRole("region", { name: "Prévia da fonte" });
  await expect(previewRegion.getByText("vendas_sul")).toBeVisible();
  await expect(previewRegion.getByText("mssql")).toBeVisible();
  await expect(previewRegion.getByText("produção")).toBeVisible();
  await page.getByRole("button", { name: "Confirmar cadastro" }).click();
  await expect(page.getByRole("link", { name: "Iniciar treinamento" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "não publica" })).toBeVisible();
  expect(writes.some((path) => path.endsWith("/publicar"))).toBe(false);
  await page.getByRole("link", { name: "Iniciar treinamento" }).click();
  await expect(page).toHaveURL(/#\/training/);
});

test("conta errada pede Entrar com a Filial Sul e não grava", async ({ page }) => {
  const { writes } = await mockConsole(page, {
    verify: async (route) => {
      await route.fulfill({
        status: 409,
        json: {
          error: {
            code: "SOURCE_ACCOUNT_MISMATCH",
            message: "A conta autenticada é a Matriz.",
          },
        },
      });
    },
  });
  await openAssistant(page);
  await page.getByRole("button", { name: "Titular de Filial Sul" }).click();
  const holder = page.getByRole("form", { name: "Entrada protegida do titular da fonte" });
  await holder.getByLabel("Nome da base").fill("Vendas");
  await holder.getByLabel("Para que essa base será usada?").fill("Consulta");
  await holder.getByLabel("E-mail do titular da fonte").fill("matriz@example.test");
  await holder.getByLabel("Senha do titular da fonte").fill("x");
  await holder.getByLabel("Token técnico da base").fill("token-matriz");
  await holder.getByRole("button", { name: "Verificar acesso e identidade" }).click();
  await expect(page.getByRole("heading", { name: "Entrar com a Filial Sul" })).toBeVisible();
  await expect(page.getByText("sem trocar o responsável da persona")).toBeVisible();
  expect(writes.filter((path) => path.endsWith("/fontes"))).toEqual([]);
});

test("resposta perdida mostra Conferir resultado e recupera a fonte pelo attemptId", async ({
  page,
}) => {
  await mockConsole(page, {
    commit: async (route) => {
      await route.fulfill({ body: "", contentType: "text/plain" });
    },
  });
  await openAssistant(page);
  await page.getByRole("button", { name: "Titular de Filial Sul" }).click();
  const holder = page.getByRole("form", { name: "Entrada protegida do titular da fonte" });
  await holder.getByLabel("Nome da base").fill("Vendas");
  await holder.getByLabel("Para que essa base será usada?").fill("Consulta");
  await holder.getByLabel("E-mail do titular da fonte").fill("sul@example.test");
  await holder.getByLabel("Senha do titular da fonte").fill("x");
  await holder.getByLabel("Token técnico da base").fill("token-tecnico");
  await holder.getByRole("button", { name: "Verificar acesso e identidade" }).click();
  await page.getByRole("button", { name: "Responsável da persona" }).click();
  await page.getByRole("button", { name: "Confirmar cadastro" }).click();
  await expect(page.getByRole("heading", { name: "Conferir resultado" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Conferir resultado" })).toBeVisible();
  await page.getByRole("button", { name: "Conferir resultado" }).click();
  await expect(page.getByRole("link", { name: "Iniciar treinamento" })).toBeVisible();
});

test("recarga após incerteza retoma Conferir resultado pelo attemptId, sem novo envio", async ({
  page,
}) => {
  const { writes } = await mockConsole(page, { resumeAttemptId: preview.attemptId });
  await openAssistant(page);
  await expect(page.getByRole("heading", { name: "Conferir resultado" })).toBeVisible();
  await expect(
    page.getByRole("form", { name: "Entrada protegida do titular da fonte" }),
  ).toHaveCount(0);
  expect(
    writes.filter((path) => path.endsWith("/fontes/verificar") || path.endsWith("/fontes")),
  ).toEqual([]);
  await page.getByRole("button", { name: "Conferir resultado" }).click();
  await expect(page.getByRole("link", { name: "Iniciar treinamento" })).toBeVisible();
  expect(
    writes.filter((path) => path.endsWith("/fontes/verificar") || path.endsWith("/fontes")),
  ).toEqual([]);
});

test("pedido pendente acompanha sem pedir credenciais", async ({ page }) => {
  await mockConsole(page, { accessState: "pending" });
  await openAssistant(page);
  await expect(page.getByRole("heading", { name: "Aguardar a decisão" })).toBeVisible();
  await expect(
    page.getByRole("form", { name: "Entrada protegida do titular da fonte" }),
  ).toHaveCount(0);
  await expect(page.getByText("Não envie outro e-mail.")).toBeVisible();
});

test("pedido aprovado abre cadastro com a identidade da conta adicional sem copiar IDs", async ({
  page,
}) => {
  await mockConsole(page, { viaAgents: true });
  // A troca de persona pode ocorrer antes da primeira resposta de contas da sessão.
  let releaseAccounts!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseAccounts = resolve;
  });
  const loadingAccounts = page.waitForRequest("**/api/admin/contas");
  await page.route(
    "**/api/admin/contas",
    async (route) => {
      await pending;
      await route.fallback();
    },
    { times: 1 },
  );
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await loadingAccounts;
  try {
    await page.getByRole("combobox", { name: /^Persona/ }).selectOption(personaId);
  } finally {
    releaseAccounts();
  }
  await page.getByRole("link", { name: "Minhas contas", exact: true }).click();
  const useAccount = page.getByRole("button", {
    name: "Usar " + handoff.expectedClientId,
    exact: true,
  });
  await expect(useAccount).toBeEnabled();
  await useAccount.click();
  await page.getByRole("link", { name: "Agentes e solicitações", exact: true }).click();
  await page.getByRole("button", { name: "Abrir cadastro da base", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Confirmar a conta da fonte" })).toBeVisible();
  const stored = await page.evaluate(() =>
    sessionStorage.getItem("se7e:source-connection-handoff"),
  );
  expect(JSON.parse(stored ?? "null")).toMatchObject({
    accountRef: handoff.accountRef,
    expectedClientId: handoff.expectedClientId,
    requestRevision: "4",
    requestId: handoff.requestId,
    agentId: handoff.agentId,
    holderDistinct: true,
  });
});
