import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_EXECUTION_PIN } from "../../src/application/persona-v2/gestao/refs.js";
import {
  GESTAO_F02_RECUPERAR_FONTE,
  GESTAO_MCP_ROTAS_F10,
} from "../../src/application/persona-v2/gestao/rotas.js";
import { GESTAO_F10_PIN_GAPS } from "../../src/domain/persona-v2/gestao/instalacao.js";
import { GESTAO_F10_PORTS } from "../helpers/gestao-f10/resources.js";

describe("F10 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
  });

  it("uses isolated port 5398 and not 5388 I02 hub", () => {
    expect(GESTAO_F10_PORTS.mcp).toBe(5398);
    expect(GESTAO_F10_PORTS.mcp).not.toBe(5388);
    expect(GESTAO_F10_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F10_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F10_PORTS.mcp).not.toBe(5318);
  });

  it("keeps F02 source recover on a different path from installation recover", () => {
    expect(GESTAO_MCP_ROTAS_F10.recuperarInstalacao).toBe(
      "POST /api/gestao/agentes/{agentId}/recuperar-instalacao",
    );
    expect(GESTAO_F02_RECUPERAR_FONTE).toBe(
      "POST /api/admin/personas/{id}/fontes/{fonteId}/recuperar",
    );
    expect(GESTAO_MCP_ROTAS_F10.recuperarInstalacao).not.toBe(GESTAO_F02_RECUPERAR_FONTE);
  });

  it("documents Windows, replicas, F03 production, F09 and live socket as gaps not passes", () => {
    expect(GESTAO_F10_PIN_GAPS).toContain("WINDOWS_PLUG_AGENTE_COOPERATION_UNAVAILABLE");
    expect(GESTAO_F10_PIN_GAPS).toContain("PRISMA_TWO_REPLICAS_NOT_AVAILABLE");
    expect(GESTAO_F10_PIN_GAPS).toContain("NO_LIVE_SOCKET_F04");
    expect(GESTAO_F10_PIN_GAPS).toContain("NO_F03_PRODUCTION_CATALOG");
    expect(GESTAO_F10_PIN_GAPS).toContain("NO_F09_ADMIN_GLOBAL");
    expect(GESTAO_F10_PIN_GAPS).toContain("NO_ODBC_OR_LOCAL_HISTORY_RESTORE");
  });

  it("does not mount F10, /management/* or /mcp/gestao in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF10App");
    expect(production).not.toContain("f10Instalacao");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
  });
});
