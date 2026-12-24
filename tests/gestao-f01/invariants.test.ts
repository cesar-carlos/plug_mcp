import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_EXECUTION_PIN } from "../../src/application/persona-v2/gestao/refs.js";
import { GESTAO_F01_PIN_GAPS } from "../../src/domain/persona-v2/gestao/cadastro.js";
import { GESTAO_F01_PORTS } from "../helpers/gestao-f01/resources.js";

describe("F01 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
  });

  it("uses an isolated Q01-like port that is not 5188 or 5288", () => {
    expect(GESTAO_F01_PORTS.mcp).toBe(5298);
    expect(GESTAO_F01_PORTS.email).toBe(5299);
    expect(GESTAO_F01_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F01_PORTS.mcp).not.toBe(5288);
  });

  it("documents fake retry and Prisma gaps without counting skip as pass", () => {
    expect(GESTAO_F01_PIN_GAPS).toContain("H031_FAKE_RETRY_NOOP");
    expect(GESTAO_F01_PIN_GAPS).toContain("FAKE_DOES_NOT_PROVE_PRISMA_TOKEN_CONSUMPTION");
  });

  it("does not mount F01 or /management/* in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF01App");
    expect(production).not.toContain("f01CadastroPublico");
    expect(production).not.toContain("/management/");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
  });
});
