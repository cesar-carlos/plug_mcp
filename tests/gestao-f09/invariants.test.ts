import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import {
  GESTAO_HUB_ROTAS_F09,
  GESTAO_MCP_ROTAS_F09,
} from "../../src/application/persona-v2/gestao/rotas.js";
import { GESTAO_F09_PIN_GAPS, GESTAO_F09_PORT } from "../../src/domain/persona-v2/gestao/admin.js";
import { GESTAO_F09_PORTS } from "../helpers/gestao-f09/resources.js";

describe("F09 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
  });

  it("uses isolated port 5378 and not earlier gestão ports", () => {
    expect(GESTAO_F09_PORTS.mcp).toBe(5378);
    expect(GESTAO_F09_PORT).toBe(5378);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5298);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5308);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5318);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5328);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5338);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5348);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5358);
    expect(GESTAO_F09_PORTS.mcp).not.toBe(5368);
  });

  it("documents pin gaps without counting skip as pass", () => {
    expect(GESTAO_F09_PIN_GAPS).toContain("PRISMA_TWO_REPLICAS_NOT_AVAILABLE");
    expect(GESTAO_F09_PIN_GAPS).toContain("NO_H024_RECOVER_INSTALLATION");
    expect(GESTAO_F09_PIN_GAPS).toContain("NO_LIVE_SOCKET_F04");
    expect(GESTAO_F09_PIN_GAPS).toContain("NO_F04_IN_PRODUCTION");
    expect(GESTAO_F09_PIN_GAPS).toContain("NO_F07_ACTIONS");
    expect(GESTAO_F09_PIN_GAPS).toContain("NO_F08_SQL");
  });

  it("does not mount F09, /management/* or /mcp/gestao in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF09App");
    expect(production).not.toContain("f09Admin");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
  });

  it("maps H025–H027 and H073 without assuming F04 socket or H024", () => {
    expect(GESTAO_HUB_ROTAS_F09.agentesDoUsuario).toBe("GET /users/{userId}/agents");
    expect(GESTAO_HUB_ROTAS_F09.desativarCatalogo).toBe("DELETE /agents/catalog/{agentId}");
    expect(GESTAO_HUB_ROTAS_F09.statusUsuario).toBe("PATCH /admin/users/{id}/status");
    expect(GESTAO_HUB_ROTAS_F09.metricas).toBe("GET /metrics");
    expect(GESTAO_MCP_ROTAS_F09.agentesDoUsuario).toBe("GET /api/gestao/usuarios/{userId}/agentes");
    expect(GESTAO_MCP_ROTAS_F09.desativarCatalogo).toBe(
      "POST /api/gestao/catalogo/{agentId}/desativar",
    );
    expect(GESTAO_MCP_ROTAS_F09.metricas).toBe("GET /api/gestao/metricas");
  });

  it("gates JSON metrics by capability and does not render raw Prometheus data", () => {
    const consoleSource = readFileSync(resolve("web/src/persona-v2/PersonaConsole.vue"), "utf8");
    expect(consoleSource).not.toContain("GestaoAdminMetricas");
    expect(consoleSource).not.toContain("gestao-admin-metricas");
    const vue = readFileSync(resolve("web/src/persona-v2/GestaoAdminMetricas.vue"), "utf8");
    expect(vue).toContain("props.services.metrics()");
    const workspace = readFileSync(
      resolve("web/src/persona-v2/gestao/ServiceWorkspace.vue"),
      "utf8",
    );
    expect(workspace).toMatch(/<GestaoAdminMetricas\s+v-if="enabled\.includes\('F09'\)"/);
    expect(consoleSource).toContain("<ServiceWorkspace");
    expect(vue).not.toMatch(/prometheus|text\/plain/i);
  });
});
