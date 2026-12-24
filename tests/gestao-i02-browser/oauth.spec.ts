import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  GESTAO_OAUTH_ISSUER_PATH,
  GESTAO_OAUTH_MCP_PATH,
  GESTAO_OAUTH_SCOPE,
} from "../../src/application/persona-v2/gestao-catalog.js";
import {
  GESTAO_I02_PLAYWRIGHT_FIXTURE,
  type GestaoI02PlaywrightFixture,
} from "../helpers/gestao-i02/harness.js";
import {
  GESTAO_I02_MCP_ORIGIN,
  GESTAO_I02_OAUTH_CLIENT_ID,
  GESTAO_I02_OAUTH_REDIRECT,
} from "../helpers/gestao-i02/resources.js";

test("V08 OAuth de gestão com PKCE e CIMD isolado autoriza só a seleção do navegador", async ({
  page,
  request,
}) => {
  const fixture = JSON.parse(
    readFileSync(GESTAO_I02_PLAYWRIGHT_FIXTURE, "utf8"),
  ) as GestaoI02PlaywrightFixture;
  const headers = { Origin: GESTAO_I02_MCP_ORIGIN };
  const login = await request.post("/api/gestao/login", {
    headers,
    data: { email: fixture.agentOwnerEmail, password: fixture.password },
  });
  expect(login.status()).toBe(200);
  const { csrfToken } = (await login.json()) as { csrfToken: string };
  const action = "listar_solicitacoes_recebidas";
  const omitted = "preparar_decisao_de_acesso";
  const issued = await request.post("/api/gestao/tokens", {
    headers: { ...headers, "x-csrf-token": csrfToken },
    data: {
      name: "V08 OAuth browser",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      actions: [action, omitted],
      agentIds: [fixture.vendasOwnedId],
    },
  });
  expect(issued.status()).toBe(201);
  const { bearer } = (await issued.json()) as { bearer: string };
  const verifier = randomBytes(32).toString("base64url");
  const state = randomUUID();
  const client = {
    client_id: GESTAO_I02_OAUTH_CLIENT_ID,
    resource: GESTAO_I02_MCP_ORIGIN + GESTAO_OAUTH_MCP_PATH,
  };
  const query = new URLSearchParams({
    ...client,
    redirect_uri: GESTAO_I02_OAUTH_REDIRECT,
    scope: GESTAO_OAUTH_SCOPE,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state,
  });
  // Only the local client callback is intercepted. The provider serves both forms.
  await page.route(GESTAO_I02_OAUTH_REDIRECT + "?*", (route) =>
    route.fulfill({ body: "OK", contentType: "text/plain" }),
  );
  await page.goto(GESTAO_OAUTH_ISSUER_PATH + "/authorize?" + query.toString());
  await page.getByLabel("Token de gestão").fill(bearer);
  await page.getByRole("button", { name: "Revisar conexão" }).click();
  await expect(page.getByText(/Revise o acesso de gestão/u)).toBeVisible();
  await expect(page.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  const prepare = page.getByLabel("Preparar um pedido para revisão humana");
  await expect(prepare).toBeVisible();
  await expect(prepare).toHaveValue(omitted);
  const read = page.getByLabel("Consultar pedidos de acesso recebidos");
  await expect(read).toHaveValue(action);
  await read.check();
  await page.getByLabel(fixture.vendasOwnedId).check();
  await page.getByRole("button", { name: "Confirmar conexão" }).click();
  await page.waitForURL(GESTAO_I02_OAUTH_REDIRECT + "?*");
  const callback = new URL(page.url());
  expect(callback.searchParams.get("state")).toBe(state);
  expect(callback.href.includes(bearer)).toBe(false);
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("Código de autorização ausente.");
  const endpoint = GESTAO_OAUTH_ISSUER_PATH + "/token";
  const tokens = await page.request.post(endpoint, {
    headers,
    form: {
      ...client,
      grant_type: "authorization_code",
      code,
      redirect_uri: GESTAO_I02_OAUTH_REDIRECT,
      code_verifier: verifier,
    },
  });
  expect(tokens.status()).toBe(200);
  const result = (await tokens.json()) as {
    scope: string;
    token_type: string;
    access_token: string;
    refresh_token: string;
  };
  expect(result.scope).toBe(GESTAO_OAUTH_SCOPE);
  expect(result.token_type).toBe("Bearer");
  const listed = await page.request.post(GESTAO_OAUTH_MCP_PATH, {
    headers: { ...headers, Authorization: "Bearer " + result.access_token },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect(listed.status()).toBe(200);
  const {
    result: { tools },
  } = (await listed.json()) as { result: { tools: { name: string }[] } };
  const names = tools.map((tool) => tool.name);
  expect(names).toContain(action);
  expect(names).not.toContain(omitted);
  const form = { ...client, grant_type: "refresh_token", refresh_token: result.refresh_token };
  expect((await page.request.post(endpoint, { headers, form })).status()).toBe(200);
  const replay = await page.request.post(endpoint, { headers, form });
  expect(replay.status()).toBeGreaterThanOrEqual(400);
  expect(await replay.json()).toMatchObject({ error: "invalid_grant" });
});
