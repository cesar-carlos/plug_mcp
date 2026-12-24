import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_MCP_ROTAS_F07 } from "../../src/application/persona-v2/gestao/rotas.js";
import { GESTAO_F07_PIN_GAPS, GESTAO_F07_PORT } from "../../src/domain/persona-v2/gestao/acoes.js";
import { GESTAO_F07_PORTS } from "../helpers/gestao-f07/resources.js";

describe("F07 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
  });

  it("uses isolated port 5358 and not earlier gestão ports", () => {
    expect(GESTAO_F07_PORTS.mcp).toBe(5358);
    expect(GESTAO_F07_PORT).toBe(5358);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5298);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5308);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5318);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5328);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5338);
    expect(GESTAO_F07_PORTS.mcp).not.toBe(5348);
  });

  it("documents pending lines without counting skip as pass", () => {
    expect(GESTAO_F07_PIN_GAPS).toContain("NO_LIVE_AGENT_SOCKET");
    expect(GESTAO_F07_PIN_GAPS).toContain("ENABLE_ACTION_IO_HOMOLOGATION_OFF");
    expect(GESTAO_F07_PIN_GAPS).toContain("NO_F02_REST_ADAPTER");
    expect(GESTAO_F07_PIN_GAPS).toContain("NO_F03_CATALOG_IN_PRODUCTION");
    expect(GESTAO_F07_PIN_GAPS).toContain("NO_MCP_GESTAO_TOOLS");
    expect(GESTAO_F07_PIN_GAPS).toContain("NO_F04_IN_PRODUCTION");
    expect(GESTAO_F07_PIN_GAPS).toContain("H066_CLOSED_ONLY_IN_I03");
    expect(GESTAO_F07_PIN_GAPS).toContain("SAFE_EXECUTION_NOT_GUARANTEED_WITHOUT_AGENT");
  });

  it("does not mount F07, /management/*, /mcp/gestao or I/O homologation in production", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF07App");
    expect(production).not.toContain("f07Acoes");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
    expect(production).not.toContain("ENABLE_ACTION_IO_HOMOLOGATION");
  });

  it("declares action routes as POST except isolated health", () => {
    expect(GESTAO_MCP_ROTAS_F07.health).toBe("GET /api/f07/health");
    expect(GESTAO_MCP_ROTAS_F07.executar).toBe("POST /api/gestao/acoes/executar");
    expect(GESTAO_MCP_ROTAS_F07.validar).toBe("POST /api/gestao/acoes/validar");
    expect(GESTAO_MCP_ROTAS_F07.cancelar).toBe("POST /api/gestao/acoes/cancelar");
    expect(GESTAO_MCP_ROTAS_F07.acompanhar).toBe("POST /api/gestao/acoes/acompanhar");
    expect(GESTAO_MCP_ROTAS_F07.entrada).toBe("POST /api/gestao/acoes/entrada");
    expect(GESTAO_MCP_ROTAS_F07.fecharEntrada).toBe("POST /api/gestao/acoes/fechar-entrada");
    expect(GESTAO_MCP_ROTAS_F07.estadoEntrada).toBe("POST /api/gestao/acoes/estado-entrada");
    expect(GESTAO_MCP_ROTAS_F07.saida).toBe("POST /api/gestao/acoes/saida");
    expect(GESTAO_MCP_ROTAS_F07.catalogo).toBe("POST /api/gestao/acoes/catalogo");
    expect(GESTAO_MCP_ROTAS_F07.conciliar).toBe("POST /api/gestao/acoes/conciliar");
  });
});
