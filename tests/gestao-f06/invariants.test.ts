import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_MCP_ROTAS_F06 } from "../../src/application/persona-v2/gestao/rotas.js";
import {
  GESTAO_F06_PIN_GAPS,
  GESTAO_F06_PORT,
} from "../../src/domain/persona-v2/gestao/eventos.js";
import { GESTAO_F06_PORTS } from "../helpers/gestao-f06/resources.js";

describe("F06 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
  });

  it("uses isolated port 5348 and not earlier gestão ports", () => {
    expect(GESTAO_F06_PORTS.mcp).toBe(5348);
    expect(GESTAO_F06_PORT).toBe(5348);
    expect(GESTAO_F06_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F06_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F06_PORTS.mcp).not.toBe(5298);
    expect(GESTAO_F06_PORTS.mcp).not.toBe(5308);
    expect(GESTAO_F06_PORTS.mcp).not.toBe(5318);
    expect(GESTAO_F06_PORTS.mcp).not.toBe(5328);
    expect(GESTAO_F06_PORTS.mcp).not.toBe(5338);
  });

  it("documents F05/F03/mcp gaps without counting skip as pass", () => {
    expect(GESTAO_F06_PIN_GAPS).toContain("NO_F05_PERSISTED_SUBSCRIPTION");
    expect(GESTAO_F06_PIN_GAPS).toContain("NO_F03_CATALOG");
    expect(GESTAO_F06_PIN_GAPS).toContain("NO_MCP_GESTAO_TOOLS");
    expect(GESTAO_F06_PIN_GAPS).toContain("NO_HUB_REPLICA_FIXTURE");
    expect(GESTAO_F06_PIN_GAPS).toContain("DELIVERY_NOT_CLAIMED");
  });

  it("does not mount F06, /management/* or /mcp/gestao in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF06App");
    expect(production).not.toContain("f06Eventos");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
  });

  it("declares preview, confirm and conferir without a publish GET", () => {
    expect(GESTAO_MCP_ROTAS_F06.previa).toBe("POST /api/admin/eventos/previa");
    expect(GESTAO_MCP_ROTAS_F06.publicar).toBe("POST /api/admin/eventos/publicar");
    expect(GESTAO_MCP_ROTAS_F06.conferir).toBe("POST /api/admin/eventos/conferir");
  });
});
