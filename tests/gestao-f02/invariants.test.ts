import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_EXECUTION_PIN } from "../../src/application/persona-v2/gestao/refs.js";
import { GESTAO_MCP_ROTAS_F02 } from "../../src/application/persona-v2/gestao/rotas.js";
import { GESTAO_F02_PORTS } from "../helpers/gestao-f02/resources.js";

describe("F02 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
  });

  it("uses isolated port 5308, never 5188, 5288 or 5298", () => {
    expect(GESTAO_F02_PORTS.mcp).toBe(5308);
    expect(GESTAO_F02_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F02_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F02_PORTS.mcp).not.toBe(5298);
  });

  it("does not mount F02 or /management/* in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF02App");
    expect(production).not.toContain("f02AcessoManutencao");
    expect(production).not.toContain("/management/");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
  });

  it("declares the isolated conferir route without pretending durable attempt storage", () => {
    expect(GESTAO_MCP_ROTAS_F02.sairConferir).toBe("POST /api/admin/acessos/sair/conferir");
  });
});
