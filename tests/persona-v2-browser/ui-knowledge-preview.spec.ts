import { expect, test, type Page } from "@playwright/test";
import { retrievalFixture } from "../evaluation/persona-v2-retrieval-corpus.js";

// Same authorized in-memory catalog as IA02. No external service or business query.
async function fixture(page: Page) {
  const tools: string[] = [];
  const writes: string[] = [];
  const catalog = retrievalFixture();
  const control = { hold: Promise.resolve(), denied: false };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    if (path === "/api/admin/login") {
      json = { csrfToken: "fixture", expiresAt: new Date(Date.now() + 3600000).toISOString() };
    } else if (route.request().method() !== "GET") {
      writes.push(path);
    } else if (path === "/api/admin/personas") {
      json = {
        personas: ["first", "second"].map((id) => ({
          id,
          name: id,
          instructions: "",
          specialty: "Teste",
          active: true,
          authorizationVersion: 1,
        })),
      };
    } else if (path.endsWith("/fontes")) {
      json = { fontes: [] };
    } else if (path.endsWith("/skills")) {
      json = { skills: [] };
    } else if (path.endsWith("/tokens")) {
      json = { tokens: [] };
    } else if (path.endsWith("/progresso")) {
      json = { checkedAt: new Date().toISOString(), steps: [] };
    } else if (path.endsWith("/oauth")) {
      json = { enabled: false };
    } else if (path.endsWith("/delegation")) {
      json = { version: 1, active: false, expiresAt: null, administrative: [] };
    }
    await route.fulfill({ json });
  });
  await page.route("**/mcp", async (route) => {
    const { params } = route.request().postDataJSON() as {
      params: { name: string; arguments: { pergunta?: string } };
    };
    tools.push(params.name);
    expect(route.request().headers().authorization).toBe("Bearer fixture-reader");
    const discovery = params.name === "buscar_contexto";
    if (discovery) {
      await control.hold;
    }
    const value = control.denied
      ? { error: { message: "Acesso revogado." } }
      : discovery
        ? await catalog.search(params.arguments.pergunta!)
        : { id: "first" };
    await route.fulfill({
      json: {
        jsonrpc: "2.0",
        id: 1,
        result: {
          isError: control.denied,
          content: [{ type: "text", text: JSON.stringify(value) }],
        },
      },
    });
  });
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@local.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const persona = page.getByRole("combobox", { name: /^Persona/ });
  await persona.selectOption("first");
  await page.getByRole("link", { name: "Consultas", exact: true }).click();
  await page.getByRole("link", { name: "Usar token existente" }).click();
  await page.getByLabel("Token para conectar o cliente ou testar").fill("fixture-reader");
  await page.getByRole("link", { name: "Conhecimento", exact: true }).click();
  const explorer = page.getByRole("region", { name: "Explorar conhecimento autorizado" });
  const input = explorer.getByLabel("Termos para encontrar conhecimento");
  const list = explorer.getByRole("list", { name: "Correspondências do conhecimento" });
  async function search(question: string) {
    await input.fill(question);
    await input.press("Enter");
  }
  return { explorer, input, list, tools, writes, control, search, persona };
}

test("prévia publicada ordena como a busca, explica empates, cortes e vazio sem executar consulta", async ({
  page,
}) => {
  const { explorer, list, search, input, tools, writes, control } = await fixture(page);
  let release!: () => void;
  control.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await search("Vendas por UF");
  try {
    await expect(explorer.getByRole("button", { name: "Buscando…" })).toBeDisabled();
  } finally {
    release();
  }
  const results = list.locator(":scope > li");
  await expect(results).toHaveCount(4);
  await expect(results.first()).toContainText("Vendas por UF");
  await expect(results.first()).toContainText("Treinamento privado");
  await expect(results.first()).toContainText("Fonte");
  await expect(results.first().getByLabel("Termos encontrados").locator("span")).toHaveText([
    "vendas",
    "uf",
  ]);
  await expect(
    results.filter({ hasText: "Vendas por vendedor" }).getByLabel("Termos encontrados"),
  ).toHaveText("vendas");
  await input.fill("Margem");
  await expect(list).toHaveCount(0);
  await input.press("Enter");
  await expect(explorer.getByText(/empate no primeiro lugar/)).toBeVisible();
  await expect(list).toContainText("Margem líquida");
  await expect(list).toContainText("Margem bruta");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    expect(
      await page.evaluate<boolean>("document.documentElement.scrollWidth <= window.innerWidth"),
    ).toBe(true);
    const contrast = await page.evaluate<number>(`(() => {
      const s = getComputedStyle(document.querySelector('[aria-label="Termos encontrados"] span'));
      const luminance = color => color.match(/\\d+/g).slice(0,3).map(n => n/255)
        .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
        .reduce((sum,v,i) => sum + v*[.2126,.7152,.0722][i],0);
      const colors = [s.color,s.backgroundColor].map(luminance);
      return (Math.max(...colors) + .05)/(Math.min(...colors) + .05);
    })()`);
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }
  await search("Inventário");
  await expect(results).toHaveCount(20);
  await expect(explorer.getByText(/Primeiras vinte/)).toBeVisible();
  await search("safira");
  await expect(explorer.getByText(/Nenhuma correspondência/)).toBeVisible();
  await expect(list).toHaveCount(0);
  expect(
    await page.evaluate<string>("JSON.stringify([localStorage, sessionStorage, location.href])"),
  ).not.toMatch(/safira|Vendas por UF|fixture-reader/);
  expect(tools).toEqual(Array(4).fill(["obter_contexto_persona", "buscar_contexto"]).flat());
  expect(writes).toEqual([]);
});

test("revogação limpa as candidatas e a troca de persona descarta a pergunta", async ({ page }) => {
  const { explorer, input, list, search, tools, writes, control, persona } = await fixture(page);
  await search("Margem");
  await expect(list).toBeVisible();
  control.denied = true;
  await input.press("Enter");
  await expect(explorer.getByRole("alert")).toContainText("Acesso revogado.");
  await expect(list).toHaveCount(0);
  expect(tools).toEqual(["obter_contexto_persona", "buscar_contexto", "obter_contexto_persona"]);
  control.denied = false;
  await search("NF");
  await expect(list).toBeVisible();
  await persona.selectOption("second");
  await expect(input).toHaveValue("");
  await expect(input).toBeDisabled();
  await expect(list).toHaveCount(0);
  expect(writes).toEqual([]);
});
