import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_EXECUTION_PIN } from "../../src/application/persona-v2/gestao/refs.js";
import { GESTAO_F03_PIN_GAPS } from "../../src/domain/persona-v2/gestao/catalogo.js";
import { GESTAO_F03_PORTS } from "../helpers/gestao-f03/resources.js";

describe("F03 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
  });

  it("uses isolated port 5318 and not 5188/5288/5298/5308", () => {
    expect(GESTAO_F03_PORTS.mcp).toBe(5318);
    expect(GESTAO_F03_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F03_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F03_PORTS.mcp).not.toBe(5298);
    expect(GESTAO_F03_PORTS.mcp).not.toBe(5308);
  });

  it("documents F02/F01/F10 gaps without counting skip as pass", () => {
    expect(GESTAO_F03_PIN_GAPS).toContain("NO_F02_REST_ADAPTER");
    expect(GESTAO_F03_PIN_GAPS).toContain("NO_F01_CLIENT_AGENT_ACCESS");
    expect(GESTAO_F03_PIN_GAPS).toContain("NO_MCP_GESTAO_TOOLS");
    expect(GESTAO_F03_PIN_GAPS).toContain("PRISMA_TWO_REPLICAS_NOT_AVAILABLE");
    expect(GESTAO_F03_PIN_GAPS).toContain("NO_RECOVER_INSTALLATION");
    expect(GESTAO_F03_PIN_GAPS).toContain("NO_CONFERIR_PERSISTIDO");
    expect(GESTAO_F03_PIN_GAPS).toContain("NO_SUBSTITUTION_TOMBSTONE");
  });

  it("does not mount F03, /management/* or /mcp/gestao in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF03App");
    expect(production).not.toContain("f03Catalogo");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
  });
});
