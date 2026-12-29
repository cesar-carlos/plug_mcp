import { expect, test, type Page } from "@playwright/test";
import { queryTraining, trainingSource } from "../helpers/persona-v2-training.js";
import { indicatorProfile } from "../evaluation/persona-v2-indicators.js";

function indicator(profile: "recent" | "previous") {
  const { source, publication, metric } = indicatorProfile(profile);
  return {
    id: publication.id,
    skillId: publication.skillId,
    hash: publication.hash,
    revision: publication.revision,
    name: publication.package.name,
    sourceId: source.id,
    sourceName: source.name,
    dialect: source.dialect,
    metrics: [metric],
  };
}

async function openEditor(page: Page, refuseCopy = false) {
  const training = queryTraining();
  const draft = {
    id: "synthetic-skill",
    name: "Pedidos",
    slug: "pedidos",
    kind: "consulta",
    revision: 1,
    training,
    activePublicationId: null,
  };
  const writes: {
    path: string;
    body: { training: { semantics?: { metrics: unknown[]; synonyms: string[] } } };
  }[] = [];
  const checks: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    if (path.endsWith("/login"))
      json = { csrfToken: "fixture", expiresAt: new Date(Date.now() + 3600000).toISOString() };
    else if (path.endsWith("/skills/synthetic-skill/indicadores")) {
      const request = route.request();
      expect(request.method()).toBe("POST");
      expect(request.headers()["x-csrf-token"]).toBe("fixture");
      const body: unknown = request.postDataJSON();
      checks.push(body);
      const revalidate = !!body && typeof body === "object" && "expectedPublication" in body;
      if (revalidate && refuseCopy) {
        await route.fulfill({
          status: 409,
          json: {
            error: {
              code: "OPERATION_CONFLICT",
              message: "Origem alterada. Releia os indicadores.",
            },
          },
        });
        return;
      }
      json = {
        revision: draft.revision,
        sourceId: training.sourceId,
        dialect: training.dialect,
        publications: revalidate
          ? [indicator("recent")]
          : [
              indicator("recent"),
              indicator("previous"),
              {
                ...indicator("recent"),
                id: "missing",
                skillId: "missing",
                name: "Sem definição",
                metrics: [],
              },
            ],
      };
    } else if (route.request().method() === "POST") {
      writes.push({ path, body: route.request().postDataJSON() });
      await route.fulfill({
        status: 409,
        json: { error: { code: "OPERATION_CONFLICT", message: "Releia a revisão." } },
      });
      return;
    } else if (path === "/api/admin/personas")
      json = {
        personas: [
          {
            id: trainingSource.personaId,
            name: "Fixture",
            specialty: "Testes",
            instructions: "",
            active: true,
            authorizationVersion: 1,
          },
        ],
      };
    else if (path.endsWith("/fontes")) json = { fontes: [trainingSource] };
    else if (path.endsWith("/skills")) json = { skills: [draft] };
    else if (path.endsWith("/catalogos")) json = { catalogs: [] };
    else if (path.endsWith("/tokens")) json = { tokens: [] };
    else if (path.endsWith("/publicacao")) json = { publication: null };
    else if (path.endsWith("/testes-consulta"))
      json = {
        revision: 1,
        packageHash: null,
        casesHash: "fixture",
        cases: [],
        reports: [],
        requiredApproved: false,
        nextCursor: null,
      };
    else if (path.endsWith("/oauth")) json = { enabled: false };
    else if (path.endsWith("/progresso"))
      json = { steps: [], skills: [], sources: [], currentAvailabilityVerified: false };
    await route.fulfill({ json });
  });
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption(trainingSource.personaId);
  await page.getByRole("link", { name: "Treinamentos", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Editar treinamento", exact: true })
    .selectOption(draft.id);
  return { writes, checks };
}

test("simulador destaca termos que mudaram, limpa a pergunta e orienta sobre conflitos", async ({
  page,
}) => {
  const { checks, writes } = await openEditor(page);
  const draft = {
    name: "Pedidos",
    purpose: "Total",
    revision: 1,
    source: "Teste",
    matchedTerms: ["pedidos", "uf"],
    items: [],
    complete: true,
  };
  let calls = 0;
  await page.route("**/comparar-descoberta", (route) => {
    calls++;
    return calls === 1
      ? route.fulfill({
          json: { draft, published: null, executionAuthorized: false, semanticApproval: false },
        })
      : calls === 2
        ? route.fulfill({
            json: {
              draft,
              published: { ...draft, matchedTerms: ["pedidos", "cidade"] },
              executionAuthorized: false,
              semanticApproval: false,
            },
          })
        : route.fulfill({
            status: 409,
            headers: { "X-Request-ID": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
            json: { error: { code: "OPERATION_CONFLICT", message: "interno" } },
          });
  });
  const summary = page.getByText("Simular descoberta da consulta", { exact: true });
  const panel = page.locator("details").filter({ has: summary });
  await summary.press("Enter");
  const input = panel.getByLabel("Pergunta de exemplo");
  await input.fill("Pedidos por UF");
  await input.press("Enter");
  await expect(panel.getByText("Sem versão publicada para comparar.")).toBeVisible();
  await panel.getByRole("button", { name: "Limpar simulação" }).click();
  await expect(input).toBeFocused({ timeout: 1500 });
  await expect(input).toHaveValue("");
  await input.fill("Pedidos por UF e cidade");
  await input.press("Enter");
  await expect(panel.getByText("Só no rascunho · uf")).toBeVisible();
  await expect(panel.getByText("Só na publicação · cidade")).toBeVisible();
  await panel.screenshot({ path: test.info().outputPath("simulador.png") });
  await input.fill("Pedidos");
  await input.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("Recarregar treinamento");
  await expect(panel.getByRole("alert")).toContainText("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  await expect(panel.getByText(/Só no rascunho/)).toHaveCount(0);
  await expect(input).toHaveValue("Pedidos");
  await expect(panel).not.toContainText("interno");
  await expect(panel.getByText("Sem versão publicada para comparar.")).toHaveCount(0);
  expect(checks).toEqual([]);
  expect(writes).toEqual([]);
  expect(calls).toBe(3);
});

test("simulação longa mostra um resumo de cada versão e separa pacote inválido de conflito", async ({
  page,
}) => {
  const { writes } = await openEditor(page);
  const draft = {
    name: "Pedidos",
    purpose: "Total",
    revision: 1,
    source: "Teste",
    matchedTerms: ["pedidos"],
    complete: false,
    items: Array.from({ length: 20 }, (_, i) => ({
      kind: "column",
      label: "Campo " + (i + 1),
      origin: "privado",
      matchedTerms: ["pedidos"],
    })),
  };
  let calls = 0;
  await page.route("**/comparar-descoberta", (route) => {
    calls++;
    if (calls === 3)
      return route.fulfill({
        status: 409,
        json: { error: { code: "INVALID_PLAN", message: "detalhe-privado" } },
      });
    return route.fulfill({
      json: { draft, published: draft, executionAuthorized: false, semanticApproval: false },
    });
  });
  await page.setViewportSize({ width: 360, height: 780 });
  const summary = page.getByText("Simular descoberta da consulta", { exact: true });
  await summary.click();
  const panel = page.locator("details").filter({ has: summary });
  const input = panel.getByLabel("Pergunta de exemplo");
  await input.fill("Pedidos");
  await input.press("Enter");
  await expect(panel.getByText("Comparação concluída.")).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(6, { timeout: 1500 });
  await expect(panel.getByText(/Há mais itens nesta versão/)).toHaveCount(2);
  const expand = panel.getByRole("button", { name: /Mostrar.*rascunho/i });
  await expand.press("Enter");
  await expect(panel.getByRole("listitem")).toHaveCount(23);
  await expect(panel.getByText(/Campo 20/)).toHaveCount(1);
  await input.fill("Pedidos de hoje");
  await input.press("Enter");
  await expect(panel.getByRole("listitem")).toHaveCount(6);
  await input.fill("Total");
  await input.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("validar o rascunho");
  await expect(panel.getByRole("alert")).not.toContainText(
    /Recarregar treinamento|detalhe-privado/,
  );
  await expect(panel.getByRole("listitem")).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(calls).toBe(3);
});

test("dicionário sem definições filtra consultas por nome e base sem outra leitura", async ({
  page,
}) => {
  const { writes } = await openEditor(page);
  const { sourceId, dialect } = queryTraining();
  let reads = 0;
  await page.route("**/indicadores", (route) => {
    reads++;
    return route.fulfill({
      json: {
        sourceId,
        dialect,
        revision: 1,
        publications: Array.from({ length: 39 }, (_, i) => ({
          ...indicator("recent"),
          id: String(i),
          name: "Consulta " + (i + 1),
          sourceName: "Gestão",
          metrics: [],
        })),
      },
    });
  });
  const directory = page.locator("details.indicator-directory");
  await directory.getByText("Dicionário de indicadores", { exact: true }).click();
  await directory.getByRole("button", { name: "Listar indicadores" }).click();
  const missing = directory.getByText("Consultas sem métricas declaradas (39)");
  await missing.click();
  const filter = directory.getByRole("searchbox", { name: "Filtrar consultas sem métricas" });
  await filter.fill("gestao 39", { timeout: 1800 });
  await expect(directory.getByRole("listitem")).toHaveCount(1);
  await expect(directory.getByRole("listitem")).toContainText("Consulta 39");
  await missing.click();
  await missing.click();
  await expect(filter).toHaveValue("");
  await expect(directory.getByRole("listitem")).toHaveCount(39);
  expect(reads).toBe(1);
  expect(writes).toEqual([]);
});

test("dicionário filtra sem perder o indicador ou o mapeamento e limpa ao fechar", async ({
  page,
}) => {
  const { checks, writes } = await openEditor(page);
  const dictionary = page.locator("details.indicator-directory");
  const summary = dictionary.getByText("Dicionário de indicadores", { exact: true });
  await summary.click();
  await dictionary.getByRole("button", { name: "Listar indicadores" }).click();
  const filter = dictionary.getByRole("searchbox", { name: "Filtrar indicadores" });
  await filter.fill("liquido sul", { timeout: 2000 });
  const choice = dictionary.getByLabel("Escolher indicador");
  await expect(choice.locator("option")).toHaveCount(2);
  await choice.selectOption("previous-v2/net_sales");
  await expect(dictionary.getByText("Soma", { exact: true })).toBeVisible();
  await dictionary.screenshot({ path: test.info().outputPath("indicadores.png") });
  await filter.fill("inexistente");
  await expect(dictionary.getByText(/fora do filtro/)).toBeVisible();
  await expect(choice).toHaveValue("previous-v2/net_sales");
  await filter.fill("");
  await choice.selectOption("recent-v2/net_sales");
  await dictionary.getByLabel("Destino de orders.amount").selectOption("orders.amount");
  await filter.fill("inexistente");
  await expect(dictionary.getByLabel("Destino de orders.amount")).toHaveValue("orders.amount");
  await summary.click();
  await expect(choice).toHaveCount(0);
  await summary.click();
  await dictionary.getByRole("button", { name: "Listar indicadores" }).click();
  await expect(filter).toHaveValue("");
  expect(checks).toHaveLength(2);
  expect(writes).toEqual([]);
});

test("semântica preserva edição e envia somente rascunho por ação explícita", async ({ page }) => {
  const { writes } = await openEditor(page);
  await page.getByText("Métricas e termos comerciais", { exact: true }).click();
  await page.getByRole("button", { name: "Definir semântica comercial" }).click();
  const synonyms = page.getByLabel("Sinônimos da consulta (um por linha)");
  await synonyms.pressSequentially("Vendas liquidas");
  await expect(synonyms).toHaveValue("Vendas liquidas");
  await page.getByLabel("Sinônimos da consulta (um por linha)").fill("Receita\nVendas líquidas");
  await page.getByRole("button", { name: "Adicionar métrica", exact: true }).click();
  const metric = page.getByRole("group", { name: "Métrica 1", exact: true });
  await metric.getByRole("textbox", { name: "Identificador", exact: true }).fill("receita");
  await metric.getByRole("textbox", { name: "Nome", exact: true }).fill("Receita");
  await metric.getByLabel("Definição e fórmula comercial").fill("Soma do valor dos pedidos");
  await metric.getByLabel("Campos utilizados").selectOption(["1"]);
  await metric.getByLabel("Grão da medida").selectOption(["0"]);
  for (const label of [
    "Unidade e moeda",
    "Período, calendário e fuso",
    "Tratamento de nulos",
    "Valores negativos e devoluções",
    "Conciliação, descontos, frete e impostos",
  ]) {
    await metric.getByLabel(label).fill("Definição sintética revisada");
  }
  await page.getByText("Métricas e termos comerciais", { exact: true }).click();
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Salvar rascunho", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]!.path).toMatch(/rascunho$/);
  expect(writes[0]!.body.training.semantics).toMatchObject({
    synonyms: ["Receita", "Vendas líquidas"],
    metrics: [
      {
        id: "receita",
        inputs: [{ table: "orders", column: "amount" }],
        grain: [{ table: "orders", column: "id" }],
      },
    ],
  });
  await page.getByText("Métricas e termos comerciais", { exact: true }).click();
  await expect(metric.getByRole("textbox", { name: "Nome", exact: true })).toHaveValue("Receita");
  expect(writes).toHaveLength(1);
});

for (const refuseCopy of [false, true]) {
  test(
    refuseCopy
      ? "indicador suspenso descarta a seleção antes da cópia"
      : "dicionário compara homônimos e revalida a cópia local sem publicar",
    async ({ page }) => {
      const { writes, checks } = await openEditor(page, refuseCopy);
      await page.setViewportSize({ width: 390, height: 844 });
      const dictionary = page.locator("details.indicator-directory");
      await dictionary.getByText("Dicionário de indicadores", { exact: true }).press("Enter");
      expect(checks).toEqual([]);
      await dictionary.getByRole("button", { name: "Listar indicadores" }).click();
      const choice = dictionary.getByLabel("Escolher indicador");
      await expect(choice).toHaveValue("");
      await expect(dictionary.getByText("Consultas sem métricas declaradas (1)")).toBeVisible();
      await choice.selectOption("previous-v2/net_sales");
      await expect(dictionary.getByText(/Somente consulta/)).toBeVisible();
      const copy = dictionary.getByRole("button", { name: "Copiar indicador para edição" });
      await expect(copy).toHaveCount(0);
      await choice.selectOption("recent-v2/net_sales");
      await expect(dictionary.getByText("Há definições diferentes com este nome.")).toBeVisible();
      await dictionary.getByText(/Comparar com/).click();
      await expect(dictionary.getByText("Excluir devoluções e conciliá-las à parte")).toBeVisible();
      await dictionary.getByText("Identificação da publicação").click();
      const { id, skillId, hash } = indicator("recent");
      await expect(dictionary.getByText(hash, { exact: true })).toBeVisible();
      expect(
        await dictionary.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      ).toBe(true);
      await expect(copy).toBeDisabled();
      await dictionary.getByLabel("Destino de orders.amount").selectOption("orders.amount");
      await expect(copy).toBeDisabled();
      await dictionary.getByLabel("Destino de orders.id").selectOption("orders.id");
      await copy.click();
      if (refuseCopy) {
        await expect(dictionary.getByRole("alert")).toBeVisible();
        await expect(choice).toHaveCount(0);
      } else {
        await expect(dictionary.getByText(/Indicador copiado para a edição local/)).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Revisar publicação", exact: true }),
        ).toBeDisabled();
      }
      expect(checks).toEqual([
        { expectedRevision: 1 },
        { expectedRevision: 1, expectedPublication: { skillId, id, hash } },
      ]);
      if (refuseCopy) {
        await page.getByText("Métricas e termos comerciais", { exact: true }).click();
        await expect(
          page.getByRole("button", { name: "Definir semântica comercial" }),
        ).toBeVisible();
      } else {
        await dictionary.getByRole("button", { name: "Ir às métricas" }).click();
        await expect(page.getByLabel("Unidade e moeda")).toBeVisible({ timeout: 1500 });
        await expect(page.getByLabel("Identificador", { exact: true })).toHaveValue("net_sales");
        await expect(page.getByLabel("Unidade e moeda")).toHaveValue("BRL");
      }
      expect(writes).toEqual([]);
    },
  );
}
