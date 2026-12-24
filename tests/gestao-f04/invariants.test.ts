import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_EXECUTION_PIN } from "../../src/application/persona-v2/gestao/refs.js";
import { GESTAO_MCP_ROTAS_F04 } from "../../src/application/persona-v2/gestao/rotas.js";
import { GESTAO_F04_PIN_GAPS } from "../../src/domain/persona-v2/gestao/diagnostico.js";
import { GESTAO_F04_PORTS } from "../helpers/gestao-f04/resources.js";

describe("F04 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
  });

  it("uses isolated port 5328 and not 5188/5288/5298/5308/5318", () => {
    expect(GESTAO_F04_PORTS.mcp).toBe(5328);
    expect(GESTAO_F04_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F04_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F04_PORTS.mcp).not.toBe(5298);
    expect(GESTAO_F04_PORTS.mcp).not.toBe(5308);
    expect(GESTAO_F04_PORTS.mcp).not.toBe(5318);
  });

  it("documents pin gaps without counting skip as pass", () => {
    expect(GESTAO_F04_PIN_GAPS).toContain("NO_F02_REST_ADAPTER");
    expect(GESTAO_F04_PIN_GAPS).toContain("NO_F03_CATALOG_IN_PRODUCTION");
    expect(GESTAO_F04_PIN_GAPS).toContain("NO_MCP_GESTAO_TOOLS");
    expect(GESTAO_F04_PIN_GAPS).toContain("PRISMA_TWO_REPLICAS_NOT_AVAILABLE");
    expect(GESTAO_F04_PIN_GAPS).toContain("GET_HEALTH_ALIASES_READY_ON_PIN");
    expect(GESTAO_F04_PIN_GAPS).toContain("ENABLE_ACTION_IO_HOMOLOGATION_OFF");
    expect(GESTAO_F04_PIN_GAPS).toContain("H066_CLOSED_ONLY_IN_I03");
  });

  it("does not mount F04, /management/*, /mcp/gestao or I/O homologation in production", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF04App");
    expect(production).not.toContain("f04Diagnostico");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
    expect(production).not.toContain("ENABLE_ACTION_IO_HOMOLOGATION");
    expect(GESTAO_MCP_ROTAS_F04.comandos).toBe("POST /api/gestao/diagnostico/comandos");
  });
});
