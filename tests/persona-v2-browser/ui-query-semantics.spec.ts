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
      await page.getByText("Métricas e termos comerciais", { exact: true }).click();
      if (refuseCopy) {
        await expect(
          page.getByRole("button", { name: "Definir semântica comercial" }),
        ).toBeVisible();
      } else {
        await expect(page.getByLabel("Identificador", { exact: true })).toHaveValue("net_sales");
        await expect(page.getByLabel("Unidade e moeda")).toHaveValue("BRL");
      }
      expect(writes).toEqual([]);
    },
  );
}
