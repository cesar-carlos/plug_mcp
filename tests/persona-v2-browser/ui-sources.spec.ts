import { expect, test } from "@playwright/test";

test("bases homônimas têm identidade visível, busca útil e suspensão somente após revisão", async ({
  page,
}) => {
  const sources = [1, 2].map((n) => ({
    id: `source-${n}`,
    name: "Campo",
    purpose: "Vendas",
    dialect: "mssql",
    database: `erp_${n}`,
    environment: n === 1 ? "produção" : "homologação",
    agentId: `agent-${n}`,
    active: true,
    authorizationVersion: 1,
  }));
  const writes: string[] = [];
  const deletionBodies: unknown[] = [];
  let history = false;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    if (path.endsWith("/login"))
      json = { csrfToken: "fixture", expiresAt: new Date(Date.now() + 3600000).toISOString() };
    else if (route.request().method() !== "GET") {
      writes.push(path);
      if (path.endsWith("/excluir")) {
        deletionBodies.push(route.request().postDataJSON());
        if (deletionBodies.length === 1) {
          await route.fulfill({
            status: 409,
            json: {
              error: {
                code: "OPERATION_CONFLICT",
                message: "Cadastro possui vínculos.",
                supportId: "fixture-support",
              },
            },
          });
          return;
        }
        sources.splice(
          sources.findIndex((s) => path.includes(s.id)),
          1,
        );
      }
      if (path.endsWith("/fontes")) {
        const source = {
          ...sources[0]!,
          id: "source-3",
          database: "novo_erp",
          name: "Nova base",
        };
        sources.push(source);
        json = { fonte: source };
      }
    } else if (path === "/api/admin/personas")
      json = {
        personas: [
          {
            id: "persona",
            name: "Fixture",
            specialty: "Testes",
            instructions: "",
            active: true,
            authorizationVersion: 1,
          },
        ],
      };
    else if (path.endsWith("/fontes")) json = { fontes: sources };
    else if (path.endsWith("/skills"))
      json = {
        skills: ["consulta", "operacao_sql"].map((kind) => ({
          id: kind,
          kind,
          slug: kind,
          name: kind === "consulta" ? "Resumo mensal" : "Atualizar pedido",
          training: { sourceId: "source-1" },
          revision: 1,
          activePublicationId: null,
        })),
      };
    else if (path.endsWith("/tokens")) json = { tokens: [] };
    else if (path.endsWith("/catalogos")) json = { catalogs: [] };
    else if (path.endsWith("/oauth")) json = { enabled: false };
    else if (path.endsWith("/progresso"))
      json = { steps: [], skills: [], sources: [], currentAvailabilityVerified: false };
    else if (path.endsWith("/impacto"))
      json = {
        sourceVersion: 1,
        total: history ? 1 : 0,
        publications: history
          ? [
              {
                publicationId: "old",
                name: "Versão antiga",
                active: false,
                suspended: false,
                revision: 1,
              },
            ]
          : [],
      };
    await route.fulfill({ json });
  });
  await page.goto("/app");
  await page.getByLabel("E-mail", { exact: true }).fill("fixture@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByRole("combobox", { name: /^Persona/ }).selectOption("persona");
  await page.getByRole("link", { name: "Bases", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Buscar bases" });
  for (const query of ["erp_2", "homologacao", "source-2"]) {
    await search.fill(query);
    await expect(page.locator("#source-source-1")).toBeHidden();
    await expect(page.locator("#source-source-2")).toBeVisible();
  }
  await search.fill("fixture@example.test");
  await expect(page.getByText("Nenhum resultado.", { exact: false })).toBeVisible();
  await expect(page.getByText(/O e-mail de acesso não faz parte da busca/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Base para conhecimento" })).toBeHidden();
  await page.getByRole("button", { name: "Limpar buscar bases" }).click();
  await expect(search).toBeFocused();
  await expect(page.locator("#source-source-1")).toContainText("source-1");
  await expect(page.locator("#source-source-2")).toContainText("Há outros cadastros com este nome");
  const picker = page.getByRole("combobox", { name: "Base para conhecimento" });
  await expect(picker.locator('option[value="source-1"]')).toContainText(
    "erp_1 · produção · mssql · ID: source-1",
  );
  await expect(picker.locator('option[value="source-2"]')).toContainText(
    "erp_2 · homologação · mssql · ID: source-2",
  );
  await page.getByText("Cadastrei uma base duplicada. Como remover?", { exact: true }).click();
  await expect(page.getByText("O banco externo não será apagado.", { exact: false })).toBeVisible();
  await page.locator("#source-source-2").getByRole("button", { name: "Revisar suspensão" }).click();
  await expect(page.getByRole("form", { name: "Confirmar suspender base Campo" })).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "Continuar sem alterar" }).click();
  const trained = page.locator("#source-source-1");
  await trained.getByText(/Treinamentos vinculados \(2\)/).click();
  await expect(trained.getByText("Resumo mensal")).toBeVisible();
  await expect(trained.getByText("Atualizar pedido")).toBeVisible();
  await expect(page.locator("#source-source-2")).toContainText("Nenhum treinamento direto");
  for (const id of ["source-1", "source-2"]) {
    history = id === "source-2";
    await page
      .locator(`#source-${id}`)
      .getByRole("button", {
        name: history ? "Excluir cadastro" : "Por que não posso excluir?",
        exact: true,
      })
      .click();
    const review = page.getByRole("form", { name: "Confirmar excluir base Campo" });
    await expect(review).toContainText("Exclusão bloqueada");
    await expect(review).toContainText(
      history ? "Versão antiga" : "Há treinamentos vinculados a este ID",
    );
    await expect(review.getByRole("checkbox")).toHaveCount(0);
    await expect(
      review.getByRole("button", { name: "Excluir definitivamente este cadastro" }),
    ).toHaveCount(0);
    await review.getByRole("button", { name: "Continuar sem alterar" }).click();
  }
  history = false;
  expect(writes).toEqual([]);
  for (const attempt of [1, 2]) {
    await page
      .locator("#source-source-2")
      .getByRole("button", { name: "Excluir cadastro", exact: true })
      .click();
    const form = page.getByRole("form", { name: "Confirmar excluir base Campo" });
    const remove = form.getByRole("button", { name: "Excluir definitivamente este cadastro" });
    await expect(remove).toBeDisabled();
    await expect(form).toContainText("ID: source-2");
    await form.getByRole("checkbox").check();
    await remove.click();
    if (attempt === 1) {
      await expect(
        page.getByText("Cadastro possui vínculos.", { exact: false }).first(),
      ).toBeVisible();
      await expect(page.locator("#source-source-2")).toBeVisible();
      expect(deletionBodies).toHaveLength(1);
    }
  }
  await expect(page.locator("#source-source-2")).toHaveCount(0);
  await expect(page.locator("#source-source-1")).toBeVisible();
  expect(deletionBodies).toEqual([
    { expectedVersion: 1, confirmedSourceId: "source-2" },
    { expectedVersion: 1, confirmedSourceId: "source-2" },
  ]);

  await search.fill("erp_1");
  await page.getByText("Adicionar uma base", { exact: true }).click();
  const register = page.getByRole("form", { name: "Cadastrar base", exact: true });
  await register.getByLabel("Nome da base").fill("Nova base");
  await register.getByLabel("Para que essa base será usada?").fill("Conferência");
  await register.getByLabel("AGENT_ID").fill("11111111-1111-4111-8111-111111111111");
  await register.getByLabel("CLIENT_EMAIL").fill("contato@example.test");
  await register.getByLabel("CLIENT_PASSWORD").fill("teste");
  await register.getByLabel("CLIENT_TOKEN").fill("teste");
  await register.getByRole("button", { name: "Conectar base", exact: true }).click();
  const created = page.locator("#source-source-3");
  await expect(created).toBeVisible();
  await expect(created).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(picker).toHaveValue("source-3");
  await search.fill("inexistente");
  await expect(picker).toBeHidden();
  await page.getByRole("button", { name: "Limpar buscar bases" }).click();
  await expect(picker).toHaveValue("source-3");
});
