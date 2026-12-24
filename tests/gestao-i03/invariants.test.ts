import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_EXECUTION_PIN } from "../../src/application/persona-v2/gestao/refs.js";
import { GESTAO_MCP_ROTAS_I03 } from "../../src/application/persona-v2/gestao/rotas.js";
import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { GESTAO_I03_PORTS } from "../helpers/gestao-i03/resources.js";
import { I03_KNOWN_RESERVATIONS } from "../../src/domain/persona-v2/gestao/cobertura.js";

describe("I03 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
  });

  it("uses isolated port 5408 and not previous gestão ports", () => {
    expect(GESTAO_I03_PORTS.mcp).toBe(5408);
    expect(GESTAO_I03_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_I03_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_I03_PORTS.mcp).not.toBe(5388);
    expect(GESTAO_I03_PORTS.mcp).not.toBe(5398);
  });

  it("keeps production hooks empty and documents I03 routes as isolated", () => {
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
    expect(PRODUCTION_GESTAO_HOOKS.i03Coverage).toBeUndefined();
    expect(GESTAO_MCP_ROTAS_I03.cobertura).toBe("GET /api/i03/cobertura");
  });

  it("does not mount I03, /management/* or /mcp/gestao as production routes", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).toContain("PRODUCTION_GESTAO_HOOKS");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(production).not.toContain("createGestaoI03App");
    expect(production).not.toContain("i03Coverage:");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
  });

  it("keeps known reservations open and does not treat them as pass", () => {
    expect(I03_KNOWN_RESERVATIONS).toContain("V05_PIN_H016_IGNORES_ATTEMPT_ID");
    expect(I03_KNOWN_RESERVATIONS).toContain("H066_NOT_CLOSED");
    expect(I03_KNOWN_RESERVATIONS).toContain("V23_POSTGRES");
    expect(I03_KNOWN_RESERVATIONS).toContain("F10_WINDOWS_PLUG_AGENTE");
    expect(I03_KNOWN_RESERVATIONS).not.toContain("PASS");
  });
});
