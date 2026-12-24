import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_EXECUTION_PIN } from "../../src/application/persona-v2/gestao/refs.js";
import {
  GESTAO_HUB_ROTAS_F05,
  GESTAO_MCP_ROTAS_F05,
} from "../../src/application/persona-v2/gestao/rotas.js";
import { GESTAO_F05_PIN_GAPS } from "../../src/domain/persona-v2/gestao/dispositivos.js";
import { GESTAO_F05_PORTS } from "../helpers/gestao-f05/resources.js";

describe("F05 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
  });

  it("uses isolated port 5338, never 5188, 5288, 5298, 5308, 5318 or 5328", () => {
    expect(GESTAO_F05_PORTS.mcp).toBe(5338);
    expect(GESTAO_F05_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F05_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F05_PORTS.mcp).not.toBe(5298);
    expect(GESTAO_F05_PORTS.mcp).not.toBe(5308);
    expect(GESTAO_F05_PORTS.mcp).not.toBe(5318);
    expect(GESTAO_F05_PORTS.mcp).not.toBe(5328);
  });

  it("does not mount F05 or /management/* in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF05App");
    expect(production).not.toContain("f05Dispositivos");
    expect(production).not.toContain("/management/");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
  });

  it("maps H067–H070 without assuming F03/F04/F06/F07", () => {
    expect(GESTAO_HUB_ROTAS_F05.offlineAuthorization).toBe(
      "POST /client/me/pwa/offline-authorization",
    );
    expect(GESTAO_HUB_ROTAS_F05.pushKey).toBe("GET /client/me/pwa/push-key");
    expect(GESTAO_HUB_ROTAS_F05.subscribe).toBe(
      "PUT /client/me/pwa/subscriptions/{installationId}",
    );
    expect(GESTAO_HUB_ROTAS_F05.unsubscribe).toBe(
      "DELETE /client/me/pwa/subscriptions/{installationId}",
    );
    expect(GESTAO_MCP_ROTAS_F05.leituraLocal).toBe("POST /api/admin/dispositivos/leitura-local");
    expect(GESTAO_F05_PIN_GAPS).toContain("NO_SERVICE_WORKER_IN_THIS_SLICE");
    expect(GESTAO_F05_PIN_GAPS).toContain("F06_EVENTS_NOT_IN_THIS_SLICE");
    expect(GESTAO_F05_PIN_GAPS).toContain("F07_ACTIONS_NOT_IN_THIS_SLICE");
  });

  it("gates push key verification by capability without registering a service worker", () => {
    const vue = readFileSync(resolve("web/src/persona-v2/GestaoDispositivos.vue"), "utf8");
    const consoleSource = readFileSync(resolve("web/src/persona-v2/PersonaConsole.vue"), "utf8");
    expect(vue).not.toMatch(/navigator\.serviceWorker|service-worker\.js|serviceWorker\.register/i);
    expect(vue).toContain("props.services.pushAvailable()");
    const workspace = readFileSync(
      resolve("web/src/persona-v2/gestao/ServiceWorkspace.vue"),
      "utf8",
    );
    expect(workspace).toContain(`<GestaoDispositivos v-if="enabled.includes('F05')"`);
    expect(consoleSource).toContain("<ServiceWorkspace");
    expect(consoleSource).not.toContain("GestaoDispositivos");
    expect(consoleSource).not.toContain("gestao-dispositivos");
    const storage = readFileSync(resolve("web/src/persona-v2/gestao-dispositivos.ts"), "utf8");
    expect(storage).toContain('snapshot: "memory-while-session"');
    expect(storage).toContain("serviceWorker: false");
    expect(storage).toContain("localStorage: false");
  });
});
