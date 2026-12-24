import { expect, it, vi } from "vitest";
import { PlugServerRestAdapter } from "../../../src/infrastructure/plug-server/plug-server-rest.adapter.js";
import { SilentTestLogger } from "../../helpers/silent-logger.js";
import { PublishedReadStructureMismatch } from "../../../src/domain/ports/plug-server-gateway.port.js";

it("F08 correlaciona respostas fora de ordem e recusa todo o lote sem reenvio após erro, lacuna ou divergência", async () => {
  const expectedSource = { version: 1, dialect: "mssql", identityHash: "a".repeat(64) } as const;
  let variant = "ok";
  const http = vi.fn<typeof fetch>(async (_url, init) => {
    const { command } = JSON.parse(String(init?.body)) as {
      command: { id: string; method: string }[];
    };
    expect(command).toHaveLength(2);
    for (const item of command)
      expect(item).toMatchObject({
        method: "sql.execute",
        params: {
          database: "fixture",
          expectedSource,
          client_token: "private",
          options: { max_rows: 5 },
        },
      });
    const items = command.map(({ id }, n) => ({
      id,
      success: true,
      result: { columns: ["n"], rows: [{ n }], truncated: false },
    }));
    const second = items[1]!;
    if (variant === "duplicate") second.id = items[0]!.id;
    if (variant === "missing") items.pop();
    if (variant === "error") second.success = false;
    if (variant === "structure")
      Object.assign(second, {
        success: false,
        error: { data: { failure_code: "SOURCE_STRUCTURE_MISMATCH" } },
      });
    return Response.json({
      mode: "bridge",
      agentId: variant === "agent" ? "other" : "agent",
      requestId: "id",
      response: { type: "batch", success: true, items: items.reverse() },
    });
  });
  const adapter = new PlugServerRestAdapter("https://hub.test", new SilentTestLogger(), http);
  const send = () =>
    adapter.executePublishedReads({
      accessToken: "access",
      clientToken: "private",
      agentId: "agent",
      database: "fixture",
      expectedSource,
      timeoutMs: 2000,
      reads: [0, 1].map((n) => ({ sql: "SELECT :n AS n", params: { n }, maxRows: 5 })),
    });
  expect((await send()).map((r) => r.rows)).toEqual([[{ n: 0 }], [{ n: 1 }]]);
  for (variant of ["duplicate", "missing", "error", "agent"])
    await expect(send()).rejects.toThrow();
  variant = "structure";
  await expect(send()).rejects.toMatchObject(new PublishedReadStructureMismatch([1]));
  expect(http).toHaveBeenCalledTimes(6);
});
