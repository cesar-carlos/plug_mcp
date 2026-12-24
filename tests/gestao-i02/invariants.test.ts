import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { gestaoRegistrationManifest } from "../../src/composition/gestao-registration.js";
import { GESTAO_Q01_PORTS } from "../helpers/gestao-q01/resources.js";
import { GESTAO_I02_PORTS } from "../helpers/gestao-i02/resources.js";

describe("I02 invariantes (pin, produção no-op, portas)", () => {
  it("conserva o pin, os dois POSTs e a produção sem /management", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(gestaoRegistrationManifest().mountedByP00).toBe(false);
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).toContain("PRODUCTION_GESTAO_HOOKS");
    expect(production).not.toContain("createGestaoI01App");
    expect(production).not.toMatch(/t01PersonaTools\s*:/);
    expect(production).not.toMatch(/t02OwnerTools\s*:/);
    expect(production).not.toMatch(/m03AccessConsole\s*:/);
    expect(production).not.toContain("/management/");
    const isolated = readFileSync(resolve("src/composition/compose-gestao-i01.ts"), "utf8");
    expect(isolated).toMatch(/t01PersonaTools:/);
    expect(isolated).toMatch(/t02OwnerTools:/);
    const pedidosHttp = readFileSync(
      resolve("src/infrastructure/http/gestao-pedidos-http.ts"),
      "utf8",
    );
    expect(pedidosHttp).toContain("/decisao");
    const confirm = readFileSync(
      resolve("src/infrastructure/mcp/gestao-owner-tools-http.ts"),
      "utf8",
    );
    expect(confirm).toContain("/confirmacao");
    expect(confirm).toContain("confirmHumanDecision");
    expect(confirm).toContain("issueHumanConfirmationForm");
    expect(confirm).toContain('button type="submit" name="action" value="approve"');
    expect(confirm).toContain(
      'button class="secondary" type="submit" name="action" value="reject"',
    );
  });

  it("MCP 5288 e hub 5388; nunca 5188", () => {
    expect(GESTAO_I02_PORTS.mcp).toBe(5288);
    expect(GESTAO_I02_PORTS.mcp).toBe(GESTAO_Q01_PORTS.mcp);
    expect(GESTAO_I02_PORTS.hub).toBe(5388);
    expect(GESTAO_I02_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_I02_PORTS.hub).not.toBe(5188);
    expect(GESTAO_I02_PORTS.hub).not.toBe(5288);
  });

  // V05 exercises the current Hub HTTP writer in two-process-flow.test.ts.
  // V08 requires Chromium (gestao-i02-browser/oauth.spec.ts).
  // V23 requires PostgreSQL (persona-v2/gestao-persistence.postgres.test.ts).
  it("OAuth de gestão isolado usa cookie HTTP (não __Host) e CIMD de fixture", () => {
    const oauth = readFileSync(resolve("src/infrastructure/http/gestao-oauth.ts"), "utf8");
    expect(oauth).toContain('name: secure ? "__Host-gestao_oauth_v2" : "gestao_oauth_v2"');
    const fixture = readFileSync(resolve("tests/helpers/gestao-i02/app.ts"), "utf8");
    expect(fixture).toContain("GESTAO_I02_OAUTH_CLIENT_ID");
    expect(fixture).toContain("oauthClients");
  });
});
