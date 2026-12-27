import { queryTransportContext } from "../../../src/application/persona-v2/query-transport-context.js";
import { QueryTimings } from "../../../src/application/persona-v2/query-timings.js";
import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import pino from "pino";
import { PinoLoggerAdapter } from "../../../src/infrastructure/logging/pino-logger.adapter.js";
import { reportPersonaV2ToolError } from "../../../src/infrastructure/mcp/persona-v2-tool-error.js";
import {
  PersonaQueryReuse,
  PersonaMemoryQueryStore,
} from "../../../src/infrastructure/persona-v2/query-reuse.js";
import { structureContent } from "../../helpers/persona-v2-structure.js";
import { queryLimits } from "../../../src/domain/persona-v2/execution-limits.js";
import { DomainError } from "../../../src/domain/errors/domain-error.js";
import {
  PersonaSourceQueries,
  type SourceQueryInput,
} from "../../../src/application/persona-v2/source-query.js";
import type { SourceQueryLease } from "../../../src/domain/ports/source-query.port.js";
import {
  compileQueryTraining,
  sourceFingerprint,
} from "../../../src/application/persona-v2/query-training.js";
import { PersonaSourceQuery } from "../../../src/infrastructure/plug-server/persona-source-query.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { queryTraining, trainingSource } from "../../helpers/persona-v2-training.js";
import { canonicalJson } from "../../../src/domain/persona-v2/catalog.js";
import type {
  PlugServerGatewayPort,
  ClientTokenPolicy,
} from "../../../src/domain/ports/plug-server-gateway.port.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));
const identity = {
  personaId: trainingSource.personaId,
  tokenId: "token",
  tokenVersion: 1,
  personaVersion: 1,
};
const fixture = (dialect: typeof trainingSource.dialect = "postgres") => {
  const source = { ...trainingSource, dialect };
  const pkg = compileQueryTraining({ ...queryTraining(), dialect }, source, crypto);
  const evidence = {
    cacheFence: { revision: "1", writePending: false },
    executionLimits: queryLimits(),
    source,
    publications: [
      {
        id: "publication",
        personaId: identity.personaId,
        skillId: "skill",
        revision: 1,
        package: pkg,
        hash: crypto.sha256Hex(canonicalJson(pkg)),
        sourceVersion: 1,
        sourceFingerprint: sourceFingerprint(source, crypto),
        suspendedAt: null,
      },
    ],
  };
  const catalog = {
    query: vi.fn(async () => evidence),
    revalidateQuery: vi.fn(async () => undefined),
    sourceForVerification: vi.fn(async () => evidence.source),
    suspendStructuralQuery: vi.fn(async () => undefined),
  };
  const execute = vi.fn<SourceQueryLease["execute"]>(async () => ({
    columns: ["id", "amount"],
    rows: [{ id: 1, amount: "10.25" }],
  }));
  const revalidate = vi.fn(async () => undefined);
  const gateway = {
    authorize: vi.fn(async (): Promise<SourceQueryLease> => ({
      execute,
      revalidate,
      policyFingerprint: "a".repeat(64),
    })),
  };
  return {
    evidence,
    catalog,
    gateway,
    execute,
    revalidate,
    service: new PersonaSourceQueries(catalog, gateway),
  };
};

it.each([false, true])(
  "SQL adaptado não amplia tabela limitada a EXISTS (validation=%s)",
  async (validation) => {
    const f = fixture();
    const base = queryTraining();
    const pkg = compileQueryTraining(
      {
        ...base,
        sqlModel:
          "SELECT p.id FROM orders p WHERE EXISTS (SELECT 1 FROM parcels x WHERE x.sale=p.id)",
        tables: [
          ...base.tables,
          { name: "parcels", meaning: "Parcelas", grain: [], existenceOnly: true },
        ],
        columns: [
          ...base.columns,
          { table: "parcels", name: "sale", meaning: "Venda", classification: "livre" },
        ],
        relationships: [
          {
            from: "parcels",
            to: "orders",
            join: "inner",
            cardinality: "N:1",
            meaning: "Parcelas",
            keys: [{ from: "sale", to: "id" }],
          },
        ],
      },
      f.evidence.source,
      crypto,
    );
    f.evidence.publications[0]!.package = pkg;
    await expect(
      f.service.run(
        identity,
        { sql: "SELECT x.sale FROM parcels x WHERE x.sale>:minimum", params: { minimum: 0 } },
        validation,
      ),
    ).rejects.toMatchObject({ code: "INVALID_PLAN" });
    expect(f.gateway.authorize).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  },
);

it("COUNT_BIG é enviado intacto ao gateway MSSQL após as revalidações", async () => {
  const f = fixture("mssql");
  const sql = "SELECT COUNT_BIG(*) AS n FROM orders p WHERE p.id>:minimum";
  f.execute.mockResolvedValue({ columns: ["n"], rows: [{ n: "1" }] });
  await f.service.run(identity, { sql, params: { minimum: 0 } });
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(f.execute.mock.calls[0])).toContain("COUNT_BIG(*)");
  expect(JSON.stringify(f.execute.mock.calls[0])).not.toContain("COUNT_BIG(1)");
  expect(f.catalog.revalidateQuery).toHaveBeenCalled();
  expect(f.revalidate).toHaveBeenCalled();
});

it("telemetria real registra fases e preserva revalidação sem SQL ou identidade", async () => {
  const f = fixture();
  let output = "";
  const logger = new PinoLoggerAdapter(
    pino(
      {},
      {
        write: (line) => {
          output += line;
        },
      },
    ),
  );
  const service = new PersonaSourceQueries(
    f.catalog,
    f.gateway,
    undefined,
    new QueryTimings(100, (report) => logger.info("persona query timing", { ...report })),
  );
  const result = await service.run(identity, { params: { minimum: 0 } });
  expect(result.rows).toHaveLength(1);
  expect(f.execute).toHaveBeenCalledTimes(1);
  const report = JSON.parse(output) as { phases: Record<string, { calls: number }> };
  expect(report.phases.catalog!.calls).toBeGreaterThanOrEqual(3);
  expect(report.phases.authorization!.calls).toBeGreaterThanOrEqual(1);
  expect(report.phases.hub!.calls).toBe(1);
  expect(report.phases.serialization!.calls).toBe(1);
  expect(output).not.toMatch(/SELECT|minimum|10\.25|personaId|tokenId|params/);
  expect(f.catalog.revalidateQuery).toHaveBeenCalled();
});

const reusableFixture = () => {
  const f = fixture();
  const reuse = new PersonaQueryReuse(
    new PersonaMemoryQueryStore(),
    crypto,
    "fixture-key",
    "https://fixture.test",
    1000,
  );
  return { ...f, service: new PersonaSourceQueries(f.catalog, f.gateway, reuse), reuse };
};

it.each([false, true])(
  "paginação registra origem/publicação e não despacha (validation=%s)",
  async (validation) => {
    for (const supplied of [false, true]) {
      const f = fixture("mssql");
      const sql =
        "SELECT p.id, SUM(p.amount) AS private_total FROM orders p WHERE p.id>:minimum GROUP BY p.id ORDER BY p.id";
      f.evidence.publications[0]!.package = {
        ...f.evidence.publications[0]!.package,
        sqlModel: sql,
      };
      let failure: unknown;
      try {
        await f.service.run(
          identity,
          {
            ...(supplied ? { sql } : {}),
            params: { minimum: 927461 },
            options: { page: 1, pageSize: 30 },
          },
          validation,
        );
      } catch (error) {
        failure = error;
      }
      expect(failure).toMatchObject({ code: "INVALID_PLAN" });
      let output = "";
      const body = reportPersonaV2ToolError(
        failure,
        new PinoLoggerAdapter(
          pino(
            {},
            {
              write: (line) => {
                output += line;
              },
            },
          ),
        ),
      );
      expect(JSON.parse(output)).toMatchObject({
        supportId: body.supportId,
        errorCode: "INVALID_PLAN",
        stage: "validar_paginacao",
        paginationReason: "qualified_order_requires_simple_projection",
        publicationIds: ["publication"],
        publicationRevisions: [1],
        queryOrigin: supplied ? "sql_fornecido" : "modelo_publicado",
      });
      expect(body).toMatchObject({
        retryable: false,
        details: { paginationReason: "qualified_order_requires_simple_projection" },
      });
      expect(body).not.toHaveProperty("publicationIds");
      expect(output).not.toMatch(/SELECT|private_total|orders|minimum|927461/);
      expect(f.gateway.authorize).not.toHaveBeenCalled();
      expect(f.execute).not.toHaveBeenCalled();
    }
  },
);

it.each([false, true])(
  "INVALID_SQL correlaciona publicações autorizadas antes do envio (validation=%s)",
  async (validation) => {
    const f = fixture();
    f.evidence.publications.push({
      ...f.evidence.publications[0]!,
      id: "second-publication",
      revision: 7,
    });
    let error: unknown;
    try {
      await f.service.run(
        identity,
        { sql: "SELECT p.id FROM orders p WHERE p.id>:minimum AND", params: { minimum: 927461 } },
        validation,
      );
    } catch (cause) {
      error = cause;
    }
    expect(error).toMatchObject({ code: "INVALID_SQL", source: "sql", stage: "validar_escopo" });
    let output = "";
    const body = reportPersonaV2ToolError(
      error,
      new PinoLoggerAdapter(
        pino(
          {},
          {
            write: (line) => {
              output += line;
            },
          },
        ),
      ),
    );
    expect(JSON.parse(output)).toMatchObject({
      supportId: body.supportId,
      errorCode: "INVALID_SQL",
      sqlValidationReason: "unexpected_end",
      dialect: "postgres",
      publicationIds: ["publication", "second-publication"],
      publicationRevisions: [1, 7],
      queryOrigin: "sql_fornecido",
      parserLine: 1,
      parserColumn: expect.any(Number),
    });
    expect(output).not.toMatch(/SELECT|orders|minimum|927461|"params"|"expected"|"found"/);
    expect(body).not.toHaveProperty("publicationIds");
    expect(body).not.toHaveProperty("parserColumn");
    expect(f.gateway.authorize).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  "correlaciona publicação e grão da recusa de fanout antes do envio (validation=%s)",
  async (validation) => {
    const f = fixture();
    const training = queryTraining();
    const pkg = compileQueryTraining(
      {
        ...training,
        tables: [...training.tables, { name: "secret_items", meaning: "fixture", grain: ["id"] }],
        columns: [
          ...training.columns,
          ...["id", "order_id"].map((name) => ({
            table: "secret_items",
            name,
            meaning: "fixture",
            classification: "livre" as const,
          })),
        ],
        relationships: [
          {
            from: "secret_items",
            to: "orders",
            keys: [{ from: "order_id", to: "id" }],
            join: "inner",
            cardinality: "N:1",
            meaning: "fixture",
          },
        ],
      },
      f.evidence.source,
      crypto,
    );
    f.evidence.publications[0]!.package = pkg;
    f.evidence.publications[0]!.hash = crypto.sha256Hex(canonicalJson(pkg));
    let error: unknown;
    try {
      await f.service.run(
        identity,
        {
          sql: "SELECT SUM(p.amount) AS secret_total FROM orders p JOIN secret_items i ON i.order_id=p.id WHERE p.id>:minimum",
          params: { minimum: 927461 },
        },
        validation,
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({
      code: "AGREGACAO_INSEGURA",
      source: "sql",
      stage: "validar_escopo",
    });
    let output = "";
    const body = reportPersonaV2ToolError(
      error,
      new PinoLoggerAdapter(
        pino(
          {},
          {
            write: (line) => {
              output += line;
            },
          },
        ),
      ),
    );
    const event = JSON.parse(output);
    expect(event).toMatchObject({
      supportId: body.supportId,
      errorCode: "AGREGACAO_INSEGURA",
      aggregationReason: "measure_multiplication",
      publicationIds: ["publication"],
      publicationRevisions: [1],
      queryOrigin: "sql_fornecido",
      aggregationGrain: {
        selectPath: [],
        groupingKeyCount: 0,
        measureIndex: 0,
        sourceIndex: 0,
        targetIndex: 1,
      },
    });
    expect(output).not.toMatch(/secret_|927461|SELECT|amount|order_id|params/);
    expect(body).not.toHaveProperty("publicationIds");
    expect(body).not.toHaveProperty("aggregationGrain");
    expect(f.gateway.authorize).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  },
);

it.each([
  { name: "amount", type: "text", odbcType: -4 },
  { name: "amount", type: "text", odbcType: 7, typeSystem: "odbc_fast" },
  { name: "amount", type: "bytea", odbcType: 12 },
  { name: "amount", type: "bytea", typeSystem: "unknown" },
])("recusa consulta comum quando metadados contraditórios indicam binário", async (column) => {
  const f = fixture();
  f.execute.mockResolvedValue({
    columns: ["id", "amount"],
    rows: [{ id: 1, amount: "YQ==" }],
    columnsMetadata: [column],
  });
  await expect(f.service.run(identity, { params: { minimum: 0 } })).rejects.toMatchObject({
    code: "INCOMPLETE_INPUT",
  });
  expect(f.execute).toHaveBeenCalledTimes(1);
});

it("ODBC nativo 7 continua numérico, sem inferência de arquivo pelo código", async () => {
  const f = fixture();
  f.execute.mockResolvedValue({
    columns: ["id", "amount"],
    rows: [{ id: 1, amount: 1.5 }],
    columnsMetadata: [{ name: "amount", odbcType: 7, typeSystem: "odbc" }],
  });
  await expect(f.service.run(identity, { params: { minimum: 0 } })).resolves.toMatchObject({
    rows: [{ id: 1, amount: 1.5 }],
  });
});
it("prova estrutural compartilhada continua na conexão executora, sem cache ou singleflight", async () => {
  const f = reusableFixture();
  f.evidence.publications[0]!.package = {
    ...f.evidence.publications[0]!.package,
    sharedKnowledge: {
      catalogId: "catalog",
      publicationId: "pattern",
      publicationHash: "a".repeat(64),
      evidenceId: "evidence",
      evidenceHash: "b".repeat(64),
      content: structureContent(),
      expectedStructure: {
        version: 1,
        resources: [
          {
            resource: { schema: null, name: "orders", type: "table" },
            columns: [
              { name: "id", nativeType: "integer", nullable: false, size: null, scale: null },
            ],
          },
        ],
      },
    },
  };
  const reuse = vi.spyOn(f.reuse, "run");
  const input = { params: { minimum: 0 } };
  await f.service.run(identity, input);
  await f.service.run(identity, input);
  expect(reuse).not.toHaveBeenCalled();
  expect(f.execute).toHaveBeenCalledTimes(2);
  expect(f.execute.mock.calls[0]![3]?.resources[0]!.resource.name).toBe("orders");
});
it("cache v2 preserva leitura original e revalida hub/publicação por consumidor", async () => {
  const f = reusableFixture(),
    input = { params: { minimum: 0 } };
  const first = await f.service.run(identity, input);
  const next = await f.service.run(identity, input);
  expect(first.reuse?.kind).toBe("fresh");
  expect(next.reuse?.kind).toBe("cache");
  expect(next.provenance.readAt).toBe(first.provenance.readAt);
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(f.gateway.authorize).toHaveBeenCalledTimes(2);
  f.revalidate.mockRejectedValueOnce(new Error("remote revoked"));
  await expect(f.service.run(identity, input)).rejects.toThrow("remote revoked");
  expect(f.execute).toHaveBeenCalledTimes(1);
  f.catalog.query.mockRejectedValueOnce(new Error("token revoked"));
  await expect(f.service.run(identity, input)).rejects.toThrow("token revoked");
});
it("cache/singleflight isolam token, concessão, parâmetros, policy e revisão física", async () => {
  const f = reusableFixture(),
    input = { params: { minimum: 0 } };
  await f.service.run(identity, input);
  await f.service.run({ ...identity, tokenId: "another" }, input);
  await f.service.run(
    { ...identity, grant: { id: "grant-a", expiresAt: Date.now() + 10000 } },
    input,
  );
  await f.service.run(
    { ...identity, grant: { id: "grant-b", expiresAt: Date.now() + 10000 } },
    input,
  );
  await f.service.run(identity, { params: { minimum: 1 } });
  f.evidence.cacheFence.revision = "2";
  await f.service.run(identity, input);
  f.gateway.authorize.mockResolvedValue({
    execute: f.execute,
    revalidate: f.revalidate,
    policyFingerprint: "b".repeat(64),
  });
  await f.service.run(identity, input);
  expect(f.execute).toHaveBeenCalledTimes(7);
});
it("cada seguidor revalida concessões e não entrega linhas após recusa local", async () => {
  const f = reusableFixture(),
    input = { params: { minimum: 0 } };
  f.execute.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    return { columns: ["id", "amount"], rows: [{ id: 1, amount: "10.25" }] };
  });
  const results = await Promise.all(
    Array.from({ length: 6 }, () => f.service.run(identity, input)),
  );
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(results.filter((r) => r.reuse?.kind === "singleflight")).toHaveLength(5);
  f.catalog.revalidateQuery.mockImplementation(async (...args: unknown[]) => {
    if (args[2]) throw new Error("grant revoked before delivery");
  });
  await expect(f.service.run(identity, input)).rejects.toThrow("grant revoked before delivery");
  expect(f.execute).toHaveBeenCalledTimes(1);
});
it("escrita pendente desativa reuso e validação nunca aproveita linhas", async () => {
  const f = reusableFixture(),
    input = { params: { minimum: 0 } };
  f.evidence.cacheFence.writePending = true;
  expect((await f.service.run(identity, input)).reuse).toBeUndefined();
  await f.service.run(identity, input);
  expect(f.execute).toHaveBeenCalledTimes(2);
  f.evidence.cacheFence.writePending = false;
  f.execute.mockResolvedValue({ columns: ["id", "amount"], rows: [] });
  expect((await f.service.run(identity, input, true)).valid).toBe(true);
  expect((await f.service.run(identity, input, true)).reuse).toBeUndefined();
  expect(f.execute).toHaveBeenCalledTimes(4);
});

it("executa modelo com binding tipado, fonte e publicações exatas; revalida antes de entregar", async () => {
  const f = fixture();
  const result = await f.service.run(identity, { params: { minimum: "0" } });
  expect(f.execute).toHaveBeenCalledWith(
    expect.stringContaining(":minimum"),
    { minimum: 0 },
    expect.objectContaining({ maxRows: 5000 }),
    undefined,
  );
  expect("rows" in result && result.rows).toEqual([{ id: 1, amount: "10.25" }]);
  expect(result.provenance.publications[0]!.hash).toBe(f.evidence.publications[0]!.hash);
  expect(f.catalog.revalidateQuery).toHaveBeenCalledTimes(2);
  expect(f.revalidate).toHaveBeenCalledTimes(1);
});
it("aplica os tetos menores ao transporte e não apresenta página limitada como total", async () => {
  const f = fixture();
  f.evidence.executionLimits = { maxRows: 2, pageSize: 1, maxBytes: 4000, timeoutMs: 10000 };
  f.execute.mockResolvedValue({
    columns: ["id", "amount"],
    rows: [{ id: 1, amount: "10.25" }],
    pagination: { page: 1, pageSize: 1, hasNextPage: true, hasPreviousPage: false },
    truncated: false,
  });
  const result = await f.service.run(identity, {
    params: { minimum: 0 },
    options: { maxRows: 100, page: 1, pageSize: 20, timeoutMs: 20000, maxBytes: 10000 },
  });
  expect(f.execute.mock.calls[0]![2]).toMatchObject({ maxRows: 2, pageSize: 1 });
  expect(result.limits).toEqual(f.evidence.executionLimits);
  expect(result.completeness.complete).toBe(false);
});
it("recusa bytes excedidos sem entregar linhas ou registrar consulta entregue", async () => {
  const f = fixture();
  f.evidence.executionLimits.maxBytes = 32;
  await expect(f.service.run(identity, { params: { minimum: 0 } })).rejects.toMatchObject({
    code: "BUDGET_EXCEEDED",
  });
  expect(f.catalog.revalidateQuery.mock.calls).toHaveLength(1);
});
it("timeout reduzido vence durante autorização remota e impede SQL tardio", async () => {
  const f = fixture();
  f.evidence.executionLimits.timeoutMs = 10;
  f.gateway.authorize.mockImplementation(async () => {
    const context = queryTransportContext.getStore();
    expect(context?.personaId).toBe(identity.personaId);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(context?.signal.aborted).toBe(true);
    return { execute: f.execute, revalidate: f.revalidate };
  });
  await expect(f.service.run(identity, { params: { minimum: 0 } })).rejects.toMatchObject({
    code: "BUDGET_EXCEEDED",
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(f.execute).not.toHaveBeenCalled();
});

it("cancelamento do contexto MCP encerra espera sem executar SQL nem contaminar outra consulta", async () => {
  const f = fixture(),
    controller = new AbortController();
  f.gateway.authorize.mockImplementationOnce(async () => {
    const signal = queryTransportContext.getStore()!.signal;
    controller.abort();
    expect(signal.aborted).toBe(true);
    throw new DOMException("synthetic cancellation", "AbortError");
  });
  await expect(
    queryTransportContext.run({ personaId: identity.personaId, signal: controller.signal }, () =>
      f.service.run(identity, { params: { minimum: 0 } }),
    ),
  ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  expect(f.execute).not.toHaveBeenCalled();
  await expect(f.service.run(identity, { params: { minimum: 0 } })).resolves.toBeDefined();
  expect(f.execute).toHaveBeenCalledTimes(1);
});

it("cancelamento durante autorização impede despacho após a autorização tardia", async () => {
  const f = fixture(),
    controller = new AbortController();
  let authorized!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    authorized = resolve;
  });
  f.gateway.authorize.mockImplementationOnce(async () => {
    entered();
    await gate;
    return { execute: f.execute, revalidate: f.revalidate };
  });
  const run = queryTransportContext.run(
    { personaId: identity.personaId, signal: controller.signal },
    () => f.service.run(identity, { params: { minimum: 0 } }),
  );
  const rejected = expect(run).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  await ready;
  controller.abort();
  await rejected;
  authorized();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(f.execute).not.toHaveBeenCalled();
});

it("contexto já cancelado não inicia autorização ou SQL", async () => {
  const f = fixture(),
    controller = new AbortController();
  controller.abort();
  await expect(
    queryTransportContext.run({ personaId: identity.personaId, signal: controller.signal }, () =>
      f.service.run(identity, { params: { minimum: 0 } }),
    ),
  ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  expect(f.gateway.authorize).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
});

it("resposta SQL tardia após cancelamento não inicia revalidação ou entrega", async () => {
  const f = fixture(),
    controller = new AbortController();
  let complete!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    complete = resolve;
  });
  f.execute.mockImplementationOnce(async () => {
    entered();
    await gate;
    return { columns: ["id", "amount"], rows: [{ id: 1, amount: 2 }], truncated: false };
  });
  const run = queryTransportContext.run(
    { personaId: identity.personaId, signal: controller.signal },
    () => f.service.run(identity, { params: { minimum: 0 } }),
  );
  const rejected = expect(run).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  await ready;
  controller.abort();
  await rejected;
  const before = f.revalidate.mock.calls.length;
  complete();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(f.revalidate).toHaveBeenCalledTimes(before);
  expect(f.execute).toHaveBeenCalledTimes(1);
});
it("validar_consulta só executa envelope vazio e não aprova semântica", async () => {
  const f = fixture();
  f.execute.mockResolvedValue({ columns: ["id", "amount"], rows: [] });
  const result = await f.service.run(identity, { params: { minimum: 0 } }, true);
  expect(f.execute.mock.calls[0]![0]).toMatch(/WHERE FALSE$/);
  expect(result).toMatchObject({ valid: true, semanticApproval: false });
  expect(result).not.toHaveProperty("rows");
});
it.each([
  "DELETE FROM orders WHERE id = :minimum",
  "SELECT p.id, p.secret FROM orders p WHERE p.id > :minimum",
  "SELECT * FROM orders p WHERE p.id > :minimum",
  "SELECT p.id, p.id FROM orders p WHERE p.id > :minimum",
  "SELECT p.id FROM orders p",
  "SELECT p.id FROM other p WHERE p.id > :minimum",
])("recusa SQL antes de chamar hub: %s", async (sql) => {
  const f = fixture();
  await expect(f.service.run(identity, { sql, params: { minimum: 0 } })).rejects.toBeDefined();
  expect(f.gateway.authorize).not.toHaveBeenCalled();
});
it("recusa parâmetros não treinados, extras e coerção inválida", async () => {
  const f = fixture();
  const inputs: SourceQueryInput[] = [
    { params: { minimum: 0, extra: 1 } },
    { params: { minimum: "invalid" } },
    { sql: "SELECT id FROM orders WHERE id > :other", params: { other: 1 } },
  ];
  for (const input of inputs) {
    await expect(f.service.run(identity, input)).rejects.toBeDefined();
  }
  expect(f.gateway.authorize).not.toHaveBeenCalled();
});
it("não ignora recortes físicos com formato desconhecido", async () => {
  const f = fixture();
  f.evidence.source.rowRestrictions = [{ empresa: 1 }];
  await expect(f.service.run(identity, { params: { minimum: 0 } })).rejects.toMatchObject({
    code: "INVALID_PLAN",
  });
  expect(f.execute).not.toHaveBeenCalled();
});
it("revogação após SQL impede entrega e não repete consulta", async () => {
  const f = fixture();
  f.catalog.revalidateQuery
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("revoked"));
  await expect(f.service.run(identity, { params: { minimum: 0 } })).rejects.toThrow("revoked");
  expect(f.execute).toHaveBeenCalledTimes(1);
});
it.each([
  { columns: ["id", "amount", "password"], rows: [] },
  { columns: ["id", "amount"], rows: [{ id: 1, amount: { bytes: "secret" } }] },
  { columns: ["id", "amount"], rows: [{ id: 1, amount: 2, extra: "secret" }] },
])("recusa resposta fora da projeção ou não escalar", async (result) => {
  const f = fixture();
  f.execute.mockResolvedValue(result);
  await expect(f.service.run(identity, { params: { minimum: 0 } })).rejects.toMatchObject({
    code: "INCOMPLETE_INPUT",
  });
});
it("truncamento não é anunciado como resultado completo", async () => {
  const f = fixture();
  expect(
    (await f.service.run(identity, { params: { minimum: 0 }, options: { maxRows: 1 } }))
      .completeness,
  ).toEqual({ complete: false, truncated: true });
});
it("ausência de informação de truncamento não comprova completude para cruzamentos", async () => {
  const f = fixture();
  expect((await f.service.run(identity, { params: { minimum: 0 } })).completeness.complete).toBe(
    false,
  );
  f.execute.mockResolvedValue({
    columns: ["id", "amount"],
    rows: [{ id: 1, amount: "10.25" }],
    truncated: false,
  });
  expect((await f.service.run(identity, { params: { minimum: 0 } })).completeness.complete).toBe(
    true,
  );
});
it("PostgreSQL sem LIMIT permite paginação e LIMIT explícito continua incompatível", async () => {
  const f = fixture();
  await expect(
    f.service.run(identity, { params: { minimum: 0 }, options: { page: 1, pageSize: 10 } }),
  ).resolves.toBeDefined();
  await expect(
    f.service.run(identity, {
      sql: `${queryTraining().sqlModel} LIMIT 10`,
      params: { minimum: 0 },
      options: { page: 1, pageSize: 10 },
    }),
  ).rejects.toBeDefined();
  expect(f.execute).toHaveBeenCalledTimes(1);
});
it("prazo inclui autorização e não dispara SQL após timeout", async () => {
  const f = fixture();
  f.gateway.authorize.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { execute: f.execute, revalidate: f.revalidate };
  });
  await expect(
    f.service.run(identity, { params: { minimum: 0 }, options: { timeoutMs: 5 } }),
  ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(f.execute).not.toHaveBeenCalled();
});

const hubFixture = () => {
  let policy: ClientTokenPolicy = {
    allTables: true,
    tables: [],
    fullPolicy: {
      allViews: false,
      allPermissions: false,
      revoked: false,
      database: trainingSource.database,
      globalPermissions: { read: true, update: false, delete: false, ddl: false },
      rules: [],
    },
  };
  let version = 1;
  const credentials = {
    invalidateIdentity: vi.fn(async () => undefined),
    find: async () => ({
      id: trainingSource.credentialId,
      personaId: identity.personaId,
      version,
      emailEnc: crypto.encrypt("client-b@fixture.test"),
      passwordEnc: crypto.encrypt("password-b"),
      clientTokenEnc: crypto.encrypt("source-secret"),
    }),
  };
  const hub: PlugServerGatewayPort = {
    login: vi.fn(async () => ({ accessToken: "jwt-b", refreshToken: "refresh-b" })),
    getClientProfile: vi.fn(async () => ({ clientId: "client-b", active: true })),
    refresh: vi.fn(),
    requestAgentAccess: vi.fn(),
    putClientToken: vi.fn(),
    getAgentAccessStatus: vi.fn(async () => ({
      agentId: trainingSource.agentId,
      state: "approved" as const,
      sourceIdentity: 1 as const,
      hasClientToken: true,
      isHubConnected: true,
    })),
    getClientTokenPolicy: vi.fn(async () => policy),
    describeSource: vi.fn(async () => ({
      contractVersion: 1,
      database: trainingSource.database,
      dialect: trainingSource.dialect,
      identityHash: trainingSource.identityHash,
      identityKind: "native",
      engineVersion: "fixture",
      verifiedAt: "2026-10-11T00:00:00.000Z",
    })),
    executeSql: vi.fn(async () => ({ columns: ["id"], rows: [] })),
  };
  return {
    hub,
    credentials,
    gateway: new PersonaSourceQuery(credentials, hub, crypto),
    setPolicy: (p: ClientTokenPolicy) => {
      policy = p;
    },
    policy: () => policy,
    rotate: () => {
      version++;
    },
  };
};
it("R017 recusa a rotação da fonte antes de enviar o cancelamento ao agente", async () => {
  const f = hubFixture();
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  const effect = vi.fn();
  f.hub.cancelSql = async ({ beforeSend }) => {
    f.rotate();
    await beforeSend();
    effect();
    return true;
  };
  let cancel!: () => Promise<boolean>;
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  vi.mocked(f.hub.executeSql).mockImplementationOnce(async () => {
    await pending;
    return { columns: ["id"], rows: [] };
  });
  const run = lease.execute("SELECT id FROM orders", {}, { maxRows: 5 }, undefined, (dispatch) => {
    cancel = () => dispatch(async () => undefined);
    return () => undefined;
  });
  try {
    await vi.waitFor(() => expect(f.hub.executeSql).toHaveBeenCalledOnce());
    await expect(cancel()).rejects.toMatchObject({ code: "STALE_AUTHORIZATION" });
    expect(effect).not.toHaveBeenCalled();
  } finally {
    resolve();
    await run;
  }
});
it.each(["SELECT\n  ", "select\r\n", "SELECT\t"])(
  "envia ranking multilinha com separador aceito pelo agente (%j)",
  async (prefix) => {
    const f = hubFixture();
    const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
    const body = "id, SUM(amount) AS total\nFROM orders\nGROUP BY id ORDER BY total DESC, id";
    await lease.execute(prefix + body, {}, { maxRows: 5 });
    expect(f.hub.executeSql).toHaveBeenCalledWith(
      expect.objectContaining({ sql: prefix.slice(0, 6) + " " + body }),
    );
  },
);
it("usa Client da fonte, credenciais técnicas e database explícito; não usa identidade responsável", async () => {
  const f = hubFixture();
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  await lease.execute("SELECT id FROM orders WHERE id > :minimum", { minimum: 0 }, { maxRows: 5 });
  expect(f.hub.login).toHaveBeenCalledWith("client-b@fixture.test", "password-b");
  expect(f.hub.executeSql).toHaveBeenCalledWith(
    expect.objectContaining({
      database: trainingSource.database,
      accessToken: "jwt-b",
      clientToken: "source-secret",
      expectedSource: {
        version: 1,
        dialect: trainingSource.dialect,
        identityHash: trainingSource.identityHash,
      },
    }),
  );
  f.rotate();
  await expect(lease.revalidate()).rejects.toMatchObject({ code: "STALE_AUTHORIZATION" });
});
it.each(["SELECT\n", "WITH\r\n"])(
  "executa ranking do modelo publicado iniciado por %j",
  async (prefix) => {
    const f = fixture();
    const h = hubFixture();
    const training = queryTraining();
    const ranking =
      "p.id AS codigo, p.description AS descricao, SUM(p.qty) AS quantidade, SUM(p.amount) AS faturamento FROM orders p WHERE p.id > :minimum GROUP BY p.id, p.description";
    const sqlModel = prefix.startsWith("WITH")
      ? prefix +
        "ranking AS (SELECT " +
        ranking +
        ") SELECT r.codigo, r.descricao, r.quantidade, r.faturamento FROM ranking r WHERE r.codigo > :minimum ORDER BY faturamento DESC, codigo"
      : prefix + ranking + " ORDER BY faturamento DESC, codigo";
    const pkg = compileQueryTraining(
      {
        ...training,
        sqlModel,
        columns: [
          ...training.columns,
          ...["description", "qty"].map((name) => ({
            table: "orders",
            name,
            meaning: name,
            classification: "livre" as const,
          })),
        ],
      },
      trainingSource,
      crypto,
    );
    Object.assign(f.evidence.publications[0]!, {
      package: pkg,
      hash: crypto.sha256Hex(canonicalJson(pkg)),
    });
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(
        "CREATE TABLE orders(id INTEGER, description TEXT, qty INTEGER, amount INTEGER); INSERT INTO orders VALUES (2,'B',2,10),(1,'A',1,6),(1,'A',3,4),(3,'C',1,20),(0,'fora',99,99)",
      );
      vi.mocked(h.hub.executeSql).mockImplementation(async ({ sql, params }) => {
        expect(sql).toMatch(/^(SELECT|WITH) /);
        const stmt = db.prepare(sql);
        const rows = stmt.all({ minimum: Number(params?.minimum) });
        return { columns: stmt.columns().map((c) => c.name), rows, truncated: false };
      });
      const result = await new PersonaSourceQueries(f.catalog, h.gateway).run(identity, {
        params: { minimum: 0 },
      });
      expect("rows" in result && result.rows).toEqual([
        { codigo: 3, descricao: "C", quantidade: 1, faturamento: 20 },
        { codigo: 1, descricao: "A", quantidade: 4, faturamento: 10 },
        { codigo: 2, descricao: "B", quantidade: 2, faturamento: 10 },
      ]);
    } finally {
      db.close();
    }
  },
);
it.each([true, false])(
  "correlaciona origem do SQL e publicação apenas no log (modelo=%s)",
  async (model) => {
    const f = fixture();
    f.execute.mockRejectedValue(
      new DomainError({
        code: "INVALID_SQL",
        source: "sql_engine",
        stage: "sql.execute",
        message: "private-marker",
        hint: "private-marker",
        details: { rpcCode: -32101, sql: "private-marker" },
      }),
    );
    const failure = await f.service
      .run(identity, {
        params: { minimum: 0 },
        ...(model ? {} : { sql: queryTraining().sqlModel }),
      })
      .catch((e: unknown) => e);
    let output = "";
    const logger = new PinoLoggerAdapter(
      pino(
        {},
        {
          write: (line) => {
            output += line;
          },
        },
      ),
    );
    const response = reportPersonaV2ToolError(failure, logger);
    expect(JSON.parse(output)).toMatchObject({
      supportId: response.supportId,
      errorCode: "INVALID_SQL",
      queryOrigin: model ? "modelo_publicado" : "sql_fornecido",
      publicationIds: [f.evidence.publications[0]!.id],
      details: { rpcCode: -32101 },
    });
    expect(response).not.toHaveProperty("publicationIds");
    expect(output).not.toContain("private-marker");
  },
);
it("composição exige sourceSchema v1 vigente e recusa perda de capability sem SQL", async () => {
  const f = hubFixture();
  const resources = [{ name: "orders", type: "table" as const }];
  const fences = {
    exactResources: true as const,
    requireDatabase: true as const,
    requireSchema: true as const,
  };
  await expect(f.gateway.authorize(trainingSource, resources, fences)).rejects.toMatchObject({
    code: "CAPABILITY_UNAVAILABLE",
  });
  const allowed = {
    agentId: trainingSource.agentId,
    state: "approved" as const,
    sourceIdentity: 1 as const,
    sourceSchema: 1 as const,
    hasClientToken: true,
    isHubConnected: true,
  };
  vi.mocked(f.hub.getAgentAccessStatus).mockResolvedValue(allowed);
  const lease = await f.gateway.authorize(trainingSource, resources, fences);
  vi.mocked(f.hub.getAgentAccessStatus).mockResolvedValue({ ...allowed, sourceSchema: null });
  await expect(lease.revalidate()).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  expect(f.hub.executeSql).not.toHaveBeenCalled();
});
it("identidade divergente no RPC de inspeção suspende a fonte sem consultar dados de negócio", async () => {
  const f = hubFixture();
  f.hub.describeSchema = vi.fn(async () => {
    throw new DomainError({
      code: "CREDENTIAL_STALE",
      message: "Fixture identity changed",
      hint: "Review the isolated fixture.",
      source: "client_token_rpc",
      retryable: false,
      details: { failureCode: "SOURCE_IDENTITY_MISMATCH" },
    });
  });
  const lease = await f.gateway.authorize(
    trainingSource,
    [{ name: "public.orders", type: "table" }],
    { exactResources: true, requireDatabase: true },
  );
  await expect(
    lease.inspectSchema!({
      resources: [{ schema: "public", name: "orders", type: "table" }],
      offset: 0,
      pageSize: 1,
    }),
  ).rejects.toMatchObject({ code: "STALE_AUTHORIZATION" });
  expect(f.credentials.invalidateIdentity).toHaveBeenCalledWith(trainingSource);
  expect(f.hub.executeSql).not.toHaveBeenCalled();
});
it("policy incompleta, revogada ou de outra base não autoriza dispatch", async () => {
  const f = hubFixture();
  for (const p of [
    { allTables: true, tables: [] },
    { ...f.policy(), fullPolicy: { ...f.policy().fullPolicy!, revoked: true } },
    { ...f.policy(), fullPolicy: { ...f.policy().fullPolicy!, database: "other" } },
  ]) {
    f.setPolicy(p);
    await expect(
      f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]),
    ).rejects.toBeDefined();
  }
  expect(f.hub.executeSql).not.toHaveBeenCalled();
});
it("regras read deny prevalecem e mudança de policy antes do dispatch bloqueia", async () => {
  const f = hubFixture();
  const allow = {
    resourceType: "table" as const,
    resource: "orders",
    effect: "allow" as const,
    read: true,
    update: false,
    delete: false,
    ddl: false,
  };
  f.setPolicy({
    ...f.policy(),
    allTables: false,
    fullPolicy: { ...f.policy().fullPolicy!, rules: [allow] },
  });
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  f.setPolicy({
    ...f.policy(),
    fullPolicy: { ...f.policy().fullPolicy!, rules: [allow, { ...allow, effect: "deny" }] },
  });
  await expect(lease.execute("SELECT id FROM orders", {}, {})).rejects.toMatchObject({
    code: "AUTHORIZATION_DENIED",
  });
  expect(f.hub.executeSql).not.toHaveBeenCalled();
});
it("escopo global mantém a semântica do agente e diferencia tabelas de views", async () => {
  const f = hubFixture();
  const deny = {
    resourceType: "table" as const,
    resource: "orders",
    effect: "deny" as const,
    read: true,
    update: false,
    delete: false,
    ddl: false,
  };
  f.setPolicy({ ...f.policy(), fullPolicy: { ...f.policy().fullPolicy!, rules: [deny] } });
  await expect(
    f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]),
  ).resolves.toBeDefined();
  await expect(
    f.gateway.authorize(trainingSource, [{ name: "orders", type: "view" }]),
  ).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
  f.setPolicy({
    ...f.policy(),
    fullPolicy: {
      ...f.policy().fullPolicy!,
      globalPermissions: { read: false, update: true, delete: true, ddl: false },
    },
  });
  await expect(
    f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]),
  ).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
});

it("perda da capability de identidade entre autorização e dispatch recusa a consulta", async () => {
  const f = hubFixture();
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  vi.mocked(f.hub.getAgentAccessStatus).mockResolvedValue({
    agentId: trainingSource.agentId,
    state: "approved",
    hasClientToken: true,
    isHubConnected: true,
    sourceIdentity: null,
  });
  await expect(lease.execute("SELECT id FROM orders", {}, {})).rejects.toMatchObject({
    code: "CAPABILITY_UNAVAILABLE",
  });
  expect(f.hub.executeSql).not.toHaveBeenCalled();
});

it("divergência na conexão executora suspende a fonte e preserva a origem sem retry", async () => {
  const f = hubFixture();
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  vi.mocked(f.hub.executeSql).mockRejectedValue(
    new DomainError({
      code: "CREDENTIAL_STALE",
      message: "Source identity mismatch",
      hint: "Review source",
      source: "client_token_rpc",
      details: { failureCode: "SOURCE_IDENTITY_MISMATCH" },
    }),
  );
  await expect(lease.execute("SELECT id FROM orders", {}, {})).rejects.toMatchObject({
    code: "STALE_AUTHORIZATION",
    source: "client_token_rpc",
  });
  expect(f.credentials.invalidateIdentity).toHaveBeenCalledExactlyOnceWith(trainingSource);
  expect(f.hub.executeSql).toHaveBeenCalledTimes(1);
});

it("falha de transporte não suspende a identidade nem repete SQL", async () => {
  const f = hubFixture();
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  const failure = new DomainError({
    code: "PLUG_SERVER_ERROR",
    message: "Transport unavailable",
    hint: "Check transport",
    source: "plug_server_http",
  });
  vi.mocked(f.hub.executeSql).mockRejectedValue(failure);
  await expect(lease.execute("SELECT id FROM orders", {}, {})).rejects.toBe(failure);
  expect(f.credentials.invalidateIdentity).not.toHaveBeenCalled();
  expect(f.hub.executeSql).toHaveBeenCalledTimes(1);
});

it.each(["postgres", "mssql", "sybase"] as const)(
  "paginação %s recusa expressões antes de autorizar ou enviar SQL",
  async (dialect) => {
    for (const order of ["p.id + 1", "1", "COALESCE(p.id, 0)"]) {
      const f = fixture(dialect);
      await expect(
        f.service.run(identity, {
          sql: queryTraining().sqlModel.replace("ORDER BY p.id", `ORDER BY ${order}`),
          params: { minimum: 0 },
          options: { page: 1, pageSize: 10 },
        }),
      ).rejects.toMatchObject({ code: "INVALID_PLAN" });
      expect(f.gateway.authorize).not.toHaveBeenCalled();
      expect(f.execute).not.toHaveBeenCalled();
    }
  },
);
it.each(["postgres", "mssql", "sybase"] as const)(
  "paginação %s aceita alias projetado sem reescrever SQL",
  async (dialect) => {
    const f = fixture(dialect);
    const sql = queryTraining().sqlModel.replace("ORDER BY p.id", "ORDER BY id DESC");
    await f.service.run(identity, {
      sql,
      params: { minimum: 0 },
      options: { page: 1, pageSize: 10 },
    });
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.execute.mock.calls[0]![0]).toBe(sql);
  },
);

it.each(["postgres", "mssql", "sybase"] as const)(
  "paginação %s usa alias em projeção agregada",
  async (dialect) => {
    const f = fixture(dialect);
    const sql =
      "SELECT p.id, SUM(p.amount) AS amount FROM orders p WHERE p.id > :minimum GROUP BY p.id ORDER BY p.id";
    await expect(
      f.service.run(identity, { sql, params: { minimum: 0 }, options: { page: 1, pageSize: 10 } }),
    ).rejects.toMatchObject({ code: "INVALID_PLAN" });
    expect(f.execute).not.toHaveBeenCalled();
    const revised = sql.replace("ORDER BY p.id", "ORDER BY id");
    await f.service.run(identity, {
      sql: revised,
      params: { minimum: 0 },
      options: { page: 1, pageSize: 10 },
    });
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.execute.mock.calls[0]![0]).toBe(revised);
  },
);
it("sem paginação preserva ORDER BY por expressão; NULLS LAST paginado é recusado", async () => {
  const f = fixture();
  await f.service.run(identity, {
    sql: queryTraining().sqlModel.replace("ORDER BY p.id", "ORDER BY p.id + 1"),
    params: { minimum: 0 },
  });
  await expect(
    f.service.run(identity, {
      sql: `${queryTraining().sqlModel} NULLS LAST`,
      params: { minimum: 0 },
      options: { page: 1, pageSize: 10 },
    }),
  ).rejects.toMatchObject({ code: "INVALID_PLAN" });
  expect(f.execute).toHaveBeenCalledTimes(1);
});

it.each(["postgres", "mssql", "sybase"] as const)(
  "agregação %s com alias novo chega ao executor sem reescrita",
  async (dialect) => {
    const f = fixture(dialect);
    const sql =
      "SELECT p.id AS product, SUM(p.amount) AS total_amount FROM orders p WHERE p.id > :minimum GROUP BY p.id ORDER BY total_amount DESC, product";
    f.execute.mockResolvedValue({
      columns: ["product", "total_amount"],
      rows: [{ product: 1, total_amount: "10.25" }],
      truncated: false,
    });
    const page = await f.service.run(identity, {
      sql,
      params: { minimum: 0 },
      options: { page: 2, pageSize: 500 },
    });
    expect(page.completeness.complete).toBe(false);
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.execute.mock.calls[0]![0]).toBe(sql);
    expect(f.execute.mock.calls[0]![2]).toMatchObject({ page: 2, pageSize: 500 });
  },
);
it("ranking de 501 produtos conserva páginas explícitas e não anuncia 500 linhas como total", async () => {
  const f = fixture();
  const rows = Array.from({ length: 500 }, (_, index) => ({ id: index + 1, amount: "1.00" }));
  f.execute.mockResolvedValueOnce({
    columns: ["id", "amount"],
    rows,
    truncated: false,
    pagination: { page: 1, pageSize: 500, hasNextPage: true, hasPreviousPage: false },
  });
  f.execute.mockResolvedValueOnce({
    columns: ["id", "amount"],
    rows: [{ id: 501, amount: "1.00" }],
    truncated: false,
    pagination: { page: 2, pageSize: 500, hasNextPage: false, hasPreviousPage: true },
  });
  const first = await f.service.run(identity, {
    params: { minimum: 0 },
    options: { page: 1, pageSize: 500 },
  });
  expect(first.rows).toHaveLength(500);
  expect(first.completeness.complete).toBe(false);
  expect(first.pagination?.hasNextPage).toBe(true);
  expect(f.execute).toHaveBeenCalledTimes(1);
  const last = await f.service.run(identity, {
    params: { minimum: 0 },
    options: { page: 2, pageSize: 500 },
  });
  expect(last.rows).toHaveLength(1);
  expect(last.pagination?.hasNextPage).toBe(false);
  expect(last.completeness.complete).toBe(false);
  expect(f.execute.mock.calls.map((call) => call[2].page)).toEqual([1, 2]);
});
it("teto efetivo de 500 linhas sem paginação também não comprova ranking completo", async () => {
  const f = fixture();
  f.execute.mockResolvedValue({
    columns: ["id", "amount"],
    rows: Array.from({ length: 500 }, (_, i) => ({ id: i + 1, amount: "1.00" })),
    effectiveMaxRows: 500,
    truncated: false,
  });
  const result = await f.service.run(identity, { params: { minimum: 0 } });
  expect(result.completeness).toEqual({ complete: false, truncated: true });
  expect(f.execute).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
  "compara usos efetivos entre pacotes, equivalentes=%s",
  async (equivalent) => {
    const f = fixture();
    const training = queryTraining();
    const second = compileQueryTraining(
      {
        ...training,
        columns: training.columns.map((c) => ({
          ...c,
          uses: equivalent
            ? ["ordenacao", "agrupamento", "join", "filtro", "projecao"]
            : ["projecao", "filtro", "ordenacao"],
        })),
      },
      trainingSource,
      crypto,
    );
    f.evidence.publications.push({
      ...f.evidence.publications[0]!,
      id: "publication2",
      skillId: "skill2",
      package: second,
      hash: crypto.sha256Hex(canonicalJson(second)),
    });
    const run = f.service.run(identity, { sql: training.sqlModel, params: { minimum: 0 } });
    if (equivalent) {
      await run;
      expect(f.execute).toHaveBeenCalledTimes(1);
    } else {
      await expect(run).rejects.toMatchObject({ code: "INVALID_PLAN" });
      expect(f.execute).not.toHaveBeenCalled();
    }
  },
);

it.each([0, 29, 30, 31, 60, 61])(
  "preserva sondagem e continuidade recebidas para %i linhas sem inferir total",
  async (total) => {
    const f = fixture();
    const pages = Math.max(1, Math.ceil(total / 30));
    for (let page = 1; page <= pages; page++) {
      const offset = (page - 1) * 30;
      const rows = Array.from({ length: Math.min(30, Math.max(0, total - offset)) }, (_, i) => ({
        id: offset + i + 1,
        amount: "1.00",
      }));
      f.execute.mockResolvedValueOnce({
        columns: ["id", "amount"],
        rows,
        truncated: false,
        pagination: {
          page,
          pageSize: 30,
          hasNextPage: offset + 30 < total,
          hasPreviousPage: page > 1,
        },
      });
      const result = await f.service.run(identity, {
        params: { minimum: 0 },
        options: { page, pageSize: 30 },
      });
      expect(result.pagination).toEqual({
        page,
        pageSize: 30,
        hasNextPage: offset + 30 < total,
        hasPreviousPage: page > 1,
      });
      expect(result.rows).toEqual(rows);
      expect(result.completeness.complete).toBe(false);
    }
    expect(f.execute).toHaveBeenCalledTimes(pages);
    expect(f.execute.mock.calls.map((c) => c[2].page)).toEqual(
      Array.from({ length: pages }, (_, i) => i + 1),
    );
    expect(new Set(f.execute.mock.calls.map((c) => c[0])).size).toBe(1);
  },
);
it("não permite que o consumidor ative extensões internas de consulta", async () => {
  const { sourceQuerySchema } = await import("../../../src/application/persona-v2/source-query.js");
  for (const options of [{ readOnly: true }, { read_only: true }, { describeQuery: true }])
    expect(sourceQuerySchema.safeParse({ params: {}, options }).success).toBe(false);
});
it("descrição interna preserva credencial, identidade e autorização na entrega", async () => {
  const f = hubFixture();
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  const describe = vi
    .fn<NonNullable<PlugServerGatewayPort["describeQuery"]>>()
    .mockResolvedValue({ contractVersion: 1, columnsMetadata: [{ name: "id", ordinal: 1 }] });
  f.hub.describeQuery = describe;
  const sql = "SELECT id FROM orders";
  await expect(lease.describeQuery!(sql)).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  expect(describe).not.toHaveBeenCalled();
  const access = await f.hub.getAgentAccessStatus("jwt-b", trainingSource.agentId);
  vi.mocked(f.hub.getAgentAccessStatus).mockResolvedValue({ ...access, sqlDescribeQuery: 1 });
  await expect(lease.describeQuery!(sql)).resolves.toMatchObject({
    columnsMetadata: [{ name: "id", ordinal: 1 }],
  });
  expect(describe).toHaveBeenCalledWith(
    expect.objectContaining({
      agentId: trainingSource.agentId,
      database: trainingSource.database,
      clientToken: "source-secret",
      sql,
      expectedSource: {
        version: 1,
        dialect: trainingSource.dialect,
        identityHash: trainingSource.identityHash,
      },
    }),
  );
  describe.mockImplementationOnce(async () => {
    f.rotate();
    return { contractVersion: 1, columnsMetadata: [{ name: "id", ordinal: 1 }] };
  });
  await expect(lease.describeQuery!(sql)).rejects.toMatchObject({ code: "STALE_AUTHORIZATION" });
  expect(f.hub.executeSql).not.toHaveBeenCalled();
});
it("não entrega leitura protegida se a extensão for perdida durante a execução", async () => {
  const f = hubFixture();
  const lease = await f.gateway.authorize(trainingSource, [{ name: "orders", type: "table" }]);
  const execute = () => lease.execute("SELECT id FROM orders", {}, { readOnly: true });
  await expect(execute()).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  expect(f.hub.executeSql).not.toHaveBeenCalled();
  const access = await f.hub.getAgentAccessStatus("jwt-b", trainingSource.agentId);
  vi.mocked(f.hub.getAgentAccessStatus).mockResolvedValueOnce({ ...access, sqlReadOnly: 1 });
  await expect(execute()).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  expect(f.hub.executeSql).toHaveBeenCalledOnce();
});
