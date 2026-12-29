import { expect, test, type Page } from "@playwright/test";
import { retrievalFixture } from "../evaluation/persona-v2-retrieval-corpus.js";

const longSearchResult = {
  complete: true,
  matches: [
    {
      name: "Preços por item",
      slug: "itens",
      purpose: "Comparar preços",
      skillId: "itens",
      publicationId: "itens-1",
      sourceIds: ["fonte"],
      matchedTerms: ["preco", "itens"],
      itemsComplete: false,
      items: Array.from({ length: 20 }, (_, i) => ({
        id: "rule:" + i,
        kind: "rule",
        label: "Preço de venda do item " + (i + 1),
        origin: { kind: "privado" },
        matchedTerms: ["preco"],
      })),
    },
  ],
};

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
        ? params.arguments.pergunta === "Preço dos itens"
          ? longSearchResult
          : await catalog.search(params.arguments.pergunta!)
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
  const openSearch = page.getByRole("link", { name: "Abrir busca inteligente" });
  await expect(openSearch).toHaveCount(0);
  await page.getByLabel("Token para conectar o cliente ou testar").fill("fixture-reader");
  await expect(openSearch).toHaveAttribute("href", /#\/knowledge$/);
  await openSearch.click();
  expect(tools).toEqual([]);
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
  await expect(explorer.getByRole("status")).toContainText("4 correspondências");
  await expect(explorer.getByRole("heading", { name: /Busca inteligente/ })).toBeVisible();
  await expect(results.first()).toContainText("Vendas por UF");
  await expect(results.first()).toContainText("Treinamento privado");
  await explorer.getByRole("form", { name: "Buscar conhecimento publicado" }).screenshot({
    path: test.info().outputPath("busca.png"),
  });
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
  await explorer.getByRole("button", { name: "Limpar pergunta" }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(explorer.getByRole("status")).toHaveCount(0);
  await input.fill("Margem");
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
  await expect(explorer.getByText(/Exibindo 20 correspondências/)).toBeVisible();
  await search("safira");
  await expect(explorer.getByText(/Nenhuma correspondência/)).toBeVisible();
  await expect(list).toHaveCount(0);
  expect(
    await page.evaluate<string>("JSON.stringify([localStorage, sessionStorage, location.href])"),
  ).not.toMatch(/safira|Vendas por UF|fixture-reader/);
  expect(tools).toEqual(Array(4).fill(["obter_contexto_persona", "buscar_contexto"]).flat());
  expect(writes).toEqual([]);
});

test("busca no celular resume evidências, mantém o aviso de corte e reinicia a expansão", async ({
  page,
}) => {
  const { search, list, tools, writes } = await fixture(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await search("Preço dos itens");
  const feedback = list.getByRole("button", { name: "Registrar feedback sobre este item" });
  await expect(feedback).toHaveCount(3);
  await expect(list.getByText(/Refine a busca ou leia o grafo/)).toBeVisible();
  const more = list.getByRole("button", { name: "Mostrar os 20 itens recebidos" });
  await more.click();
  await expect(feedback).toHaveCount(20);
  await expect(list.getByText("Preço de venda do item 20", { exact: false })).toBeVisible();
  await list.getByRole("button", { name: "Recolher itens" }).click();
  await expect(feedback).toHaveCount(3);
  await more.click();
  await search("Astronomia dos planetas");
  await expect(list).toHaveCount(0);
  await search("Preço dos itens");
  await expect(feedback).toHaveCount(3);
  expect(tools).toEqual(Array(3).fill(["obter_contexto_persona", "buscar_contexto"]).flat());
  expect(writes).toEqual([]);
});

test("Conhecimento aceita token na própria tela e permite descartá-lo sem revogar acesso", async ({
  page,
}) => {
  const { explorer, input, list, search, tools, writes, persona } = await fixture(page);
  const discard = explorer.getByRole("button", { name: "Descartar token desta sessão" });
  const session = explorer.getByText("Token informado nesta sessão");
  await session.click();
  await discard.click();
  const token = explorer.getByLabel("Token da persona", { exact: true });
  await expect(token).toHaveAttribute("type", "password");
  await expect(token).toHaveAttribute("autocomplete", "off");
  await expect(input).toBeDisabled();
  const use = explorer.getByRole("button", { name: "Usar nesta sessão" });
  await token.fill("  ");
  await expect(use).toBeDisabled();
  await token.fill("draft-secret");
  await persona.selectOption("second");
  await expect(token).toHaveValue("");
  await token.fill("fixture-reader");
  await use.click();
  await search("Margem");
  await expect(explorer.getByRole("alert")).toContainText("Este token pertence a outra persona.");
  await expect(list).toHaveCount(0);
  expect(tools).toEqual(["obter_contexto_persona"]);
  await persona.selectOption("first");
  await token.fill("  fixture-reader  ");
  await use.click();
  await expect(input).toBeFocused();
  await expect(token).toHaveCount(0);
  expect(tools).toEqual(["obter_contexto_persona"]);
  await search("Margem");
  await expect(list).toBeVisible();
  await session.click();
  await discard.click();
  await expect(token).toHaveValue("");
  await expect(input).toBeDisabled();
  await expect(input).toHaveValue("");
  await expect(list).toHaveCount(0);
  expect(
    await page.evaluate<string>("JSON.stringify([localStorage, sessionStorage, location.href])"),
  ).not.toMatch(/draft-secret|fixture-reader/);
  expect(tools).toEqual(["obter_contexto_persona", "obter_contexto_persona", "buscar_contexto"]);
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
  await expect(explorer.getByText(/publique uma consulta/i)).toBeVisible({ timeout: 1500 });
  await expect(explorer.getByRole("link", { name: "Abrir treinamentos" })).toHaveAttribute(
    "href",
    /training/,
  );
  await expect(explorer.getByRole("link", { name: "Usar token existente" })).toBeVisible();
  await expect(list).toHaveCount(0);
  expect(writes).toEqual([]);
});
