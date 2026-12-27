import { expect, it, vi } from "vitest";
import { SilentTestLogger } from "../helpers/silent-logger.js";
import {
  PlugServerRestAdapter,
  normalizeSqlResult,
} from "../../src/infrastructure/plug-server/plug-server-rest.adapter.js";
import {
  hasBinaryIndication,
  isBinaryColumn,
} from "../../src/application/persona-v2/binary-attachment.js";

const input = {
  accessToken: "jwt",
  agentId: "fixture",
  clientToken: "token",
  database: "db",
  expectedSource: { version: 1, dialect: "postgres", identityHash: "a".repeat(64) },
  sql: "SELECT n FROM t WHERE n = :n",
  params: { n: 5 },
} as const;
const metadata = {
  name: "n",
  ordinal: 1,
  odbc_type: 3,
  type_system: "odbc",
  native_type: "numeric",
  nullable: false,
  size: 0,
  precision: 12,
  scale: 0,
};
const normalized = {
  name: "n",
  ordinal: 1,
  odbcType: 3,
  typeSystem: "odbc",
  nativeType: "numeric",
  nullable: false,
  size: 0,
  precision: 12,
  scale: 0,
};
const description = { contractVersion: 1, column_metadata: [metadata] };
const rows = { columns: ["n"], rows: [], column_metadata: [metadata] };
const read = { ...input, options: { readOnly: true, maxRows: 10 } } as const;
function fixture(
  capabilities: Record<string, unknown>,
  result: unknown = description,
  respond?: (id: string) => Response,
) {
  const calls: unknown[] = [];
  const http = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method === "GET")
      return Response.json({
        agent: {
          agentId: input.agentId,
          hasClientToken: true,
          isHubConnected: true,
          sourceIdentity: 1,
          ...capabilities,
        },
      });
    const payload = JSON.parse(String(init?.body));
    calls.push(payload);
    return (
      respond?.(payload.command.id) ??
      Response.json({
        mode: "bridge",
        response: {
          type: "single",
          success: true,
          item: { id: payload.command.id, success: true, result },
        },
      })
    );
  });
  return {
    adapter: new PlugServerRestAdapter("https://fixture.test", new SilentTestLogger(), http),
    calls,
    http,
  };
}

it("descreve em RPC única com provas e parâmetros sem executar ou paginar", async () => {
  const { adapter, calls } = fixture({ sqlDescribeQuery: 1, sourceSchema: 1 });
  const expectedStructure = {
    version: 1 as const,
    resources: [
      {
        resource: { schema: null, name: "t", type: "table" as const },
        columns: [{ name: "n", nativeType: "numeric", nullable: false, size: null, scale: 0 }],
      },
    ],
  };
  await expect(adapter.describeQuery({ ...input, expectedStructure })).resolves.toEqual({
    contractVersion: 1,
    columnsMetadata: [normalized],
  });
  expect(calls).toEqual([
    {
      agentId: "fixture",
      timeoutMs: expect.any(Number),
      command: {
        jsonrpc: "2.0",
        id: expect.any(String),
        method: "sql.describeQuery",
        params: {
          contractVersion: 1,
          sql: input.sql,
          params: input.params,
          database: "db",
          client_token: "token",
          expectedSource: input.expectedSource,
          expectedStructure,
        },
      },
    },
  ]);
});
it("envia read_only somente por opção expressa em uma execução individual", async () => {
  const { adapter, calls } = fixture({ sqlReadOnly: 1 }, rows);
  await expect(adapter.executeSql({ ...read, queryRequestId: "fixture-id" })).resolves.toEqual({
    columns: ["n"],
    rows: [],
    columnsMetadata: [normalized],
  });
  expect(calls).toMatchObject([
    {
      command: {
        id: "fixture-id",
        method: "sql.execute",
        params: {
          client_token: "token",
          sql: input.sql,
          params: input.params,
          expectedSource: input.expectedSource,
          database: "db",
          options: { read_only: true, max_rows: 10 },
        },
      },
    },
  ]);
  expect(JSON.stringify(calls)).not.toMatch(/multi_result|prefer_db_streaming/);
});
it("mantém execução antiga sem preflight adicional ou flag implícita", async () => {
  const { adapter, calls, http } = fixture({}, { rows: [], columns: ["n"] }, () =>
    Response.json({ result: { rows: [], columns: ["n"] } }),
  );
  await adapter.executeSql(input);
  expect(http).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(calls)).not.toContain("read_only");
});
it.each([
  {},
  { sqlReadOnly: true, sqlDescribeQuery: "1" },
  { sqlReadOnly: 2, sqlDescribeQuery: 0 },
  { sqlReadOnly: 1, sqlDescribeQuery: 1, capabilityScope: "remote" },
  { sqlReadOnly: 1, sqlDescribeQuery: 1, isHubConnected: false },
  { sqlReadOnly: 1, sqlDescribeQuery: 1, sourceIdentity: null },
])("não rebaixa capacidades ausentes, incoerentes ou não negociadas %j", async (caps) => {
  const { adapter, calls } = fixture(caps);
  await expect(adapter.executeSql(read)).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  await expect(adapter.describeQuery(input)).rejects.toMatchObject({
    code: "CAPABILITY_UNAVAILABLE",
  });
  expect(calls).toHaveLength(0);
});
it("não confunde extensões independentes", async () => {
  const a = fixture({ sqlDescribeQuery: 1 }),
    b = fixture({ sqlReadOnly: 1 });
  await expect(a.adapter.executeSql(read)).rejects.toThrow();
  await expect(b.adapter.describeQuery(input)).rejects.toThrow();
  expect([...a.calls, ...b.calls]).toHaveLength(0);
});
it.each([
  { database: "a;b" },
  { idempotency_key: "key" },
  { clientToken: " " },
  { params: [] },
  { options: {} },
  { database: "" },
  { sql: "" },
  { client_token: "other" },
])("recusa descrição inválida %j sem rede", async (patch) => {
  const { adapter, http } = fixture({ sqlDescribeQuery: 1 });
  await expect(adapter.describeQuery({ ...input, ...patch } as typeof input)).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
});
it.each([
  { database: undefined },
  { database: " " },
  { idempotency_key: "key" },
  { clientToken: " " },
  { queryRequestId: null },
  { queryRequestId: "" },
  { options: { readOnly: false } },
  { options: { read_only: true } },
  { options: { readOnly: true, multi_result: true } },
  { options: { readOnly: true, prefer_db_streaming: true } },
  { client_token: "other" },
])("recusa execução ambígua %j sem rede", async (patch) => {
  const { adapter, http } = fixture({ sqlReadOnly: 1 }, rows);
  await expect(adapter.executeSql({ ...read, ...patch } as typeof read)).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
});
it.each(
  [
    [],
    Array.from({ length: 1025 }, (_, i) => ({ ordinal: i + 1, name: "c" + i })),
    ...[
      { name: "" },
      { name: "x".repeat(257) },
      { ordinal: 0 },
      { ordinal: 2 },
      { ordinal: null },
      { size: -1 },
      { scale: 1.5 },
      { precision: null },
      { type_system: "guess" },
      { odbc_type: "3" },
      { nullable: 0 },
      { native_type: 12 },
      { native_type: "x".repeat(257) },
      { odbc_type: undefined },
      { type_system: undefined },
      { sample: "private" },
    ].map((patch) => [{ ...metadata, ...patch }]),
  ].map((columns) => ({ columns })),
)("recusa metadados inválidos na descrição ($#)", async ({ columns }) => {
  const { adapter, calls } = fixture(
    { sqlDescribeQuery: 1 },
    { ...description, column_metadata: columns },
  );
  await expect(adapter.describeQuery(input)).rejects.toMatchObject({
    stage: "sql.describeQuery",
    retryable: false,
  });
  expect(calls).toHaveLength(1);
});
it.each([
  { ...description, rows: [] },
  { ...description, data: [] },
  { ...description, contractVersion: 2 },
])("recusa linhas, dados e outra versão ($#)", async (result) => {
  const { adapter } = fixture({ sqlDescribeQuery: 1 }, result);
  await expect(adapter.describeQuery(input)).rejects.toMatchObject({ stage: "sql.describeQuery" });
});
it.each([
  () => Response.json({ result: description }),
  () => Response.json({ id: "wrong", result: description }),
  () => Response.json({ code: "CAPABILITY_UNAVAILABLE", message: "private" }, { status: 409 }),
  (id: string) =>
    Response.json({ id, error: { code: -32008, message: "private", data: { retryable: false } } }),
])("não repete, rebaixa ou expõe falha de transporte ($#)", async (respond) => {
  const { adapter, calls } = fixture({ sqlDescribeQuery: 1, sqlReadOnly: 1 }, null, respond);
  for (const action of [() => adapter.describeQuery(input), () => adapter.executeSql(read)]) {
    const error = await action().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect(JSON.stringify(error)).not.toContain("private");
    expect(error).not.toMatchObject({ retryable: true });
  }
  expect(calls).toHaveLength(2);
});
it.each([
  { ordinal: 2 },
  { size: -1 },
  { size: Number.MAX_SAFE_INTEGER + 1 },
  { native_type: false },
  { precision: null },
  { scale: 1.1 },
])("não descarta metadados opcionais inválidos na execução %j", (patch) => {
  expect(() =>
    normalizeSqlResult({ ...rows, column_metadata: [{ ...metadata, ...patch }] }),
  ).toThrow();
});
it("recusa ordinal incompatível com a projeção explícita", () => {
  expect(() => normalizeSqlResult({ ...rows, columns: ["other"] })).toThrow();
});
it.each([{ multi_result: true }, { result_sets: [] }, { items: [] }])(
  "recusa múltiplos resultados na leitura protegida %j",
  async (extra) => {
    const { adapter, calls } = fixture({ sqlReadOnly: 1 }, { ...rows, ...extra });
    await expect(adapter.executeSql(read)).rejects.toMatchObject({
      stage: "sql.execute",
      retryable: false,
    });
    expect(calls).toHaveLength(1);
  },
);
it("tipo nativo binário bloqueia entrega comum e contradições não provam anexo", () => {
  const binary = normalizeSqlResult({
    ...rows,
    column_metadata: [{ name: "n", native_type: "bytea" }],
  }).columnsMetadata![0]!;
  expect(hasBinaryIndication(binary)).toBe(true);
  expect(isBinaryColumn({ ...binary, type: "text" })).toBe(false);
  expect(isBinaryColumn({ ...binary, odbcType: 12 })).toBe(false);
  expect(isBinaryColumn({ ...binary, nativeType: "text", odbcType: -4 })).toBe(false);
});

it("descrição mínima conserva ordinais e não inventa tipo, nulabilidade ou dimensões", async () => {
  const { adapter, calls } = fixture(
    { sqlDescribeQuery: 1 },
    {
      contractVersion: 1,
      column_metadata: [
        { name: "n", ordinal: 1 },
        { name: "n", ordinal: 2 },
      ],
    },
  );
  await expect(
    adapter.describeQuery({ ...input, sql: "SELECT n, n FROM t", params: undefined }),
  ).resolves.toEqual({
    contractVersion: 1,
    columnsMetadata: [
      { name: "n", ordinal: 1 },
      { name: "n", ordinal: 2 },
    ],
  });
  expect(JSON.stringify(calls)).not.toContain('"params":{}');
});
it("não aceita opt-in por item nem por envelope de lote", async () => {
  const { adapter, http } = fixture({ sqlReadOnly: 1 });
  const one = { sql: input.sql, params: input.params, maxRows: 1 };
  const batch = { ...input, timeoutMs: 1000, reads: [one, one] };
  await expect(
    adapter.executePublishedReads({ ...batch, reads: [one, { ...one, ...read }] }),
  ).rejects.toThrow();
  const withOption = { ...batch, options: read.options };
  await expect(adapter.executePublishedReads(withOption)).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
});
it("classifica 409 explícito sem executar a consulta em outro modo", async () => {
  const { adapter, calls } = fixture({ sqlReadOnly: 1 }, null, () =>
    Response.json({ code: "CAPABILITY_UNAVAILABLE" }, { status: 409 }),
  );
  await expect(adapter.executeSql(read)).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  expect(calls).toHaveLength(1);
});
