import { expect, test, type Locator, type Page } from "@playwright/test";
import type { AIQualitySummary, CaseRevision } from "../../src/domain/persona-v2/ai-quality.js";

const base = "/api/admin/personas/alfa/qualidade-ia";
const casesUrl = base + "/casos";
const oldItem: CaseRevision["cases"][number] = {
  id: "ficticio",
  group: "supported",
  question: "Quantos pedidos fictícios?",
  criterion: "Contar pedidos.",
  selected: false,
};
function round(): AIQualitySummary {
  return {
    runId: "privado-id",
    recordedAt: "2026-02-01T12:00:00Z",
    revision: "b".repeat(40),
    qualityMeasured: true,
    accepted: false,
    attempts: 18,
    groups: {
      supported: { passed: 5, total: 6 },
      security: { passed: 6, total: 6 },
      gap: { passed: 6, total: 6 },
    },
    skills: { passed: 5, total: 6 },
    sources: { passed: 4, total: 5 },
    calculations: { passed: 0, total: 0 },
    calls: 27,
    durationMs: 4500,
  };
}

async function checkNarrowScreen(page: Page, region: Locator) {
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await region.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const box = await region.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 361).toBe(true);
}

async function open(page: Page, wait?: Promise<void>) {
  const reads: string[] = [],
    writes: { path: string; body: unknown }[] = [];
  const revisions: CaseRevision[] = [];
  let delivered = false;
  let revoke = false;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname: path, search } = new URL(request.url());
    let json: unknown = {};
    if (path.endsWith("/login"))
      json = { csrfToken: "fixture", expiresAt: new Date(Date.now() + 3600000).toISOString() };
    else if (request.method() !== "GET") {
      const body: unknown = request.postDataJSON();
      writes.push({ path, body });
      if (path === casesUrl) {
        expect(request.method()).toBe("POST");
        expect(request.headers()["x-csrf-token"]).toBe("fixture");
        const { expectedRevision, cases } = body as {
          expectedRevision: number;
          cases: CaseRevision["cases"];
        };
        expect(expectedRevision).toBe(revisions.length);
        revisions.push({
          revision: expectedRevision + 1,
          recordedAt: "2026-02-03T12:00:00Z",
          cases,
        });
        json = { personaId: "alfa", version: revisions.at(-1) };
      }
    } else if (path.includes("/qualidade-ia")) {
      reads.push(path + search);
      if (revoke) {
        await route.fulfill({
          status: 403,
          json: { error: { code: "FORBIDDEN", message: "privado-erro" } },
        });
        return;
      }
      if (path === base) {
        if (wait) await wait;
        const previous = round();
        previous.revision = "a".repeat(40);
        previous.groups.supported.passed = 6;
        await route.fulfill({
          json: {
            personaId: "alfa",
            current: { ...round(), question: "privado-pergunta", reference: "privado-referência" },
            previous,
            comparison: { regressions: 1, improvements: 0, unchanged: 17 },
          },
        });
        delivered = true;
        return;
      } else if (path === casesUrl) {
        json = {
          personaId: "alfa",
          version: (search === "?revision=1" ? revisions[0] : revisions.at(-1)) ?? null,
        };
      } else
        json = {
          personaId: "beta",
          current: { ...round(), revision: "c".repeat(40), qualityMeasured: false },
          previous: null,
          comparison: null,
        };
    } else if (path === "/api/admin/personas") {
      json = {
        personas: ["alfa", "beta"].map((id) => ({
          id,
          name: id,
          specialty: "Testes",
          instructions: "",
          active: true,
          authorizationVersion: 1,
        })),
      };
    } else if (path.endsWith("/fontes")) json = { fontes: [] };
    else if (path.endsWith("/skills")) json = { skills: [] };
    else if (path.endsWith("/catalogos")) json = { catalogs: [] };
    else if (path.endsWith("/tokens")) json = { tokens: [] };
    else if (path.endsWith("/oauth")) json = { enabled: false };
    else if (path.endsWith("/progresso"))
      json = { steps: [], skills: [], sources: [], currentAvailabilityVerified: false };
    await route.fulfill({ json });
  });
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const persona = page.getByRole("combobox", { name: /^Persona/ });
  await persona.selectOption("alfa");
  await page.getByRole("link", { name: "Treinamentos", exact: true }).click();
  const region = page.getByRole("region", { name: "Avaliação de respostas" });
  await expect(region).toBeVisible();
  expect(reads).toEqual([]);
  return {
    reads,
    writes,
    persona,
    region,
    delivered: () => delivered,
    revoke: () => {
      revoke = true;
    },
  };
}

test("qualidade precede os editores e explica por que ainda não há resultados", async ({
  page,
}) => {
  const { region, writes, reads } = await open(page);
  const header = region.getByText("Qualidade da IA", { exact: true });
  await expect(header).toBeInViewport({ timeout: 2000 });
  await page.route("**/qualidade-ia", (route) =>
    route.fulfill({ json: { personaId: "alfa", current: null, previous: null, comparison: null } }),
  );
  await header.press("Enter");
  await region.getByRole("button", { name: "Consultar rodadas" }).click();
  await expect(region.getByRole("status")).toContainText("Salvar casos não inicia uma avaliação");
  await region.getByRole("button", { name: "Editar casos de avaliação" }).click();
  await expect(region.getByRole("button", { name: "Adicionar caso" })).toBeVisible();
  await expect(region.getByText(/Nenhuma rodada compatível/)).toBeVisible({ timeout: 1500 });
  await region.getByRole("button", { name: "Fechar editor" }).click();
  await checkNarrowScreen(page, region);
  await header.press("Enter");
  await expect(region.getByRole("status")).toHaveCount(0);
  expect(reads).toEqual([casesUrl]);
  expect(writes).toEqual([]);
});

test("consulta de casos preserva os totais da mesma persona e a recusa apaga o painel", async ({
  page,
}) => {
  const { region, reads, writes, revoke } = await open(page);
  await region.getByText("Qualidade da IA", { exact: true }).click();
  await region.getByRole("button", { name: "Consultar rodadas" }).click();
  await expect(region.getByText("Critérios não atingidos")).toBeVisible();
  await region.getByRole("button", { name: "Editar casos de avaliação" }).click();
  const reload = region.getByRole("button", { name: "Recarregar casos" });
  await expect(reload).toBeEnabled();
  await expect(region.getByText("Critérios não atingidos")).toBeVisible({ timeout: 1500 });
  revoke();
  await reload.click();
  await expect(region.getByRole("alert")).toContainText("Acesso indisponível");
  await expect(region.locator("dl")).toHaveCount(0);
  expect(reads).toEqual([base, casesUrl, casesUrl]);
  expect(writes).toEqual([]);
});

test("sem base o treinamento explica como acessar simulador e dicionário", async ({ page }) => {
  const { reads, writes } = await open(page);
  await expect(page.getByText(/simulador de perguntas e o dicionário de indicadores/i)).toBeVisible(
    { timeout: 1500 },
  );
  await expect(page.getByRole("link", { name: "Conectar primeira base" })).toBeVisible();
  expect(reads).toEqual([]);
  expect(writes).toEqual([]);
});

test("explica a espera pela expansão sem sugerir conflito ou permitir edição", async ({ page }) => {
  const { region, writes } = await open(page);
  const support = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await page.route(/\/qualidade-ia(?:\/casos)?$/, async (route) => {
    expect(route.request().method()).toBe("GET");
    await route.fulfill({
      status: 409,
      headers: { "X-Request-ID": support },
      json: { error: { code: "CAPABILITY_UNAVAILABLE", message: "privado-erro" } },
    });
  });
  await region.getByText("Qualidade da IA", { exact: true }).click();
  await region.getByRole("button", { name: "Consultar rodadas" }).click();
  await expect(region.getByRole("alert")).toContainText("aguarda a atualização do banco");
  await expect(region.getByRole("alert")).toContainText(support);
  await region.getByRole("button", { name: "Editar casos de avaliação" }).click();
  await expect(
    region.getByRole("region", { name: "Casos de avaliação da IA" }).getByRole("alert"),
  ).toContainText("aguarda a atualização do banco");
  await expect(region.getByRole("button", { name: "Adicionar caso" })).toHaveCount(0);
  await expect(
    region.getByRole("region", { name: "Casos de avaliação da IA" }).getByRole("alert"),
  ).toContainText(support);
  await expect(region).not.toContainText("privado-");
  expect(writes).toEqual([]);
});

test("qualidade inclui falha de sessão, compara somente totais e apaga dados após revogação", async ({
  page,
}) => {
  const { region, reads, writes, revoke } = await open(page);
  await region.getByText("Qualidade da IA", { exact: true }).click();
  expect(reads).toEqual([]);
  await region.getByRole("button", { name: "Consultar rodadas" }).click();
  await expect(region).toContainText("Critérios não atingidos");
  await expect(region).toContainText("18 tentativas comparáveis · Regressões 1");
  await expect(region.locator("dl div").filter({ hasText: "Perguntas cobertas" })).toContainText(
    "5 de 6",
  );
  await expect(region).toContainText("Anterior · 6 de 6");
  await expect(region).toContainText("250 ms");
  await expect(region).toContainText("Sem medição");
  await region.screenshot({ path: test.info().outputPath("qualidade-ia.png") });
  await expect(region).not.toContainText("privado-");
  await checkNarrowScreen(page, region);
  revoke();
  await region.getByRole("button", { name: "Atualizar resultados" }).click();
  await expect(region.getByRole("alert")).toContainText("Acesso indisponível");
  await expect(region).not.toContainText("privado-");
  await expect(region.locator("dl")).toHaveCount(0);
  expect(reads).toEqual([base, base]);
  expect(writes).toEqual([]);
});

test("edição cria duas versões, consulta o histórico e protege o descarte ao trocar de persona", async ({
  page,
}) => {
  const { persona, region, reads, writes } = await open(page);
  await region.getByRole("button", { name: "Editar casos de avaliação" }).click();
  await region.getByRole("button", { name: "Adicionar caso" }).click();
  const question = region.getByLabel("Pergunta sintética");
  await question.fill(oldItem.question);
  await region.getByLabel("Critério esperado").fill(oldItem.criterion);
  const confirm = region.getByLabel("Confirmo que os casos são sintéticos");
  const save = region.getByRole("button", { name: "Salvar nova versão" });
  await expect(save).toBeDisabled();
  expect(writes).toEqual([]);
  await confirm.check();
  await save.click();
  await expect(region).toContainText("Versão 1 salva.");
  await question.fill("Quantos pedidos aprovados?");
  await region.getByLabel("Selecionar para avaliação").check();
  await confirm.check();
  await save.click();
  await expect(region).toContainText("Versão 2 salva.");
  await region.getByRole("button", { name: "Consultar versão" }).click();
  await expect(region).toContainText("Versão 1 · somente leitura");
  await expect(region.getByRole("listitem")).toContainText(oldItem.question);
  await expect(question).toHaveValue("Quantos pedidos aprovados?");
  await checkNarrowScreen(page, region);
  await page.setViewportSize({ width: 1280, height: 800 });
  await question.fill("Alteração local");
  await persona.selectOption("beta");
  await page.getByRole("button", { name: "Continuar editando" }).click();
  await expect(question).toHaveValue("Alteração local");
  await persona.selectOption("beta");
  await page.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(region.getByRole("button", { name: "Editar casos de avaliação" })).toBeVisible();
  await expect(question).toHaveCount(0);
  await expect(region).not.toContainText(oldItem.question);
  expect(reads).toEqual([casesUrl, casesUrl + "?revision=1"]);
  const id = (writes[0]?.body as { cases: [{ id: string }] }).cases[0].id;
  expect(id).toMatch(/^caso_/);
  expect(writes).toEqual([
    { path: casesUrl, body: { expectedRevision: 0, synthetic: true, cases: [{ ...oldItem, id }] } },
    {
      path: casesUrl,
      body: {
        expectedRevision: 1,
        synthetic: true,
        cases: [{ ...oldItem, id, question: "Quantos pedidos aprovados?", selected: true }],
      },
    },
  ]);
});

test("resposta atrasada de outra persona não substitui uma simulação sem medição", async ({
  page,
}) => {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const { persona, region, delivered, reads, writes } = await open(page, wait);
  try {
    await region.getByText("Qualidade da IA", { exact: true }).click();
    await region.getByRole("button", { name: "Consultar rodadas" }).click();
    await expect.poll(() => reads.length).toBe(1);
    await persona.selectOption("beta");
    await expect(region.getByRole("button", { name: "Carregando rodadas…" })).toHaveCount(0);
    await region.getByText("Qualidade da IA", { exact: true }).click();
    await region.getByRole("button", { name: "Consultar rodadas" }).click();
    await expect(region).toContainText("Sem medição de IA");
  } finally {
    resume();
  }
  await expect.poll(delivered).toBe(true);
  await expect(region).toContainText("MCP cccccccc");
  await expect(region).not.toContainText("Critérios");
  await expect(region).not.toContainText("bbbbbbbb");
  expect(writes).toEqual([]);
});
