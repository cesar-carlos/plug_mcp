import { PRODUCTION_GESTAO_HOOKS } from "../../src/composition/gestao-container.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_MCP_ROTAS_F08 } from "../../src/application/persona-v2/gestao/rotas.js";
import {
  GESTAO_F08_PIN_GAPS,
  GESTAO_F08_PORT,
  GESTAO_F08_RPC,
} from "../../src/domain/persona-v2/gestao/sql.js";
import { GESTAO_F08_PORTS } from "../helpers/gestao-f08/resources.js";

describe("F08 invariants", () => {
  it("does not change the execution pin", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
  });

  it("uses isolated port 5368 and not earlier gestão ports", () => {
    expect(GESTAO_F08_PORTS.mcp).toBe(5368);
    expect(GESTAO_F08_PORT).toBe(5368);
    expect(GESTAO_F08_PORTS.mcp).not.toBe(5188);
    expect(GESTAO_F08_PORTS.mcp).not.toBe(5288);
    expect(GESTAO_F08_PORTS.mcp).not.toBe(5328);
    expect(GESTAO_F08_PORTS.mcp).not.toBe(5348);
    expect(GESTAO_F08_PORTS.mcp).not.toBe(5358);
  });

  it("documents pin gaps without counting skip as pass", () => {
    expect(GESTAO_F08_PIN_GAPS).toContain("NO_F04_LIVE_SOCKET");
    expect(GESTAO_F08_PIN_GAPS).toContain("NO_F07_ACTIONS");
    expect(GESTAO_F08_PIN_GAPS).toContain("H066_CLOSED_ONLY_IN_I03");
    expect(GESTAO_F08_PIN_GAPS).toContain("NO_REAL_ENGINE_FIXTURE");
    expect(GESTAO_F08_PIN_GAPS).toContain("BULK_INSERT_ATOMICITY_UNPROVEN");
    expect(GESTAO_F08_RPC).toEqual([
      "sql.describeSchema",
      "sql.bulkInsert",
      "sql.cancel",
      "sql.execute",
      "sql.executeBatch",
      "sql.operation.execute",
      "sql.operation.get",
      "sql.operation.cancel",
    ]);
  });

  it("does not mount F08, /management/* or /mcp/gestao in production compose", () => {
    const production = readFileSync(resolve("src/composition/compose-persona-v2.ts"), "utf8");
    expect(production).not.toContain("createGestaoF08App");
    expect(production).not.toContain("f08Sql");
    expect(production).not.toContain("/management/");
    expect(production).not.toContain("/mcp/gestao");
    expect(production).toContain("registerGestaoModules(app, PRODUCTION_GESTAO_HOOKS)");
    expect(PRODUCTION_GESTAO_HOOKS).toEqual({});
    expect(GESTAO_MCP_ROTAS_F08.consultar).toBe("POST /api/gestao/sql/consultar");
  });
});
