import { it, expect, vi } from "vitest";
import { QueryCancellations } from "../../../src/application/persona-v2/query-cancellation.js";
import { PlugServerRestAdapter } from "../../../src/infrastructure/plug-server/plug-server-rest.adapter.js";
import { SilentTestLogger } from "../../helpers/silent-logger.js";
const owner = {
  personaId: "p",
  tokenId: "t",
  personaVersion: 1,
  tokenVersion: 2,
  grant: { id: "oauth", expiresAt: 12345 },
};
it("R017 recusa outro grant, referência já consumida e confirmação perdida não libera repetição", async () => {
  const registry = new QueryCancellations();
  const { consultaId } = registry.reserve(owner, "source", ["skill"]);
  const effect = vi.fn();
  await registry.run(owner, consultaId, "source", ["skill"], async (control) => {
    control.bind(async (check) => {
      await check();
      effect();
      throw Error("ack");
    });
    await expect(
      registry.cancel({ ...owner, grant: { id: "other" } }, consultaId),
    ).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
    await expect(registry.cancel({ ...owner, tokenVersion: 3 }, consultaId)).rejects.toMatchObject({
      code: "CAPABILITY_UNAVAILABLE",
    });
    expect(effect).not.toHaveBeenCalled();
    await expect(registry.cancel(owner, consultaId)).resolves.toEqual({
      estado: "incerto",
      reenvio: false,
    });
    await expect(registry.cancel(owner, consultaId)).rejects.toMatchObject({
      code: "CAPABILITY_UNAVAILABLE",
    });
    expect(effect).toHaveBeenCalledOnce();
  });
  await expect(
    registry.run(owner, consultaId, "source", ["skill"], async () => undefined),
  ).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
});
it("R017 recusa uma consulta que terminou durante a revalidação e expira as referências", async () => {
  const registry = new QueryCancellations();
  const { consultaId } = registry.reserve(owner, "source", ["skill"]);
  await registry.run(owner, consultaId, "source", ["skill"], async (control) => {
    const release = control.bind(async (check) => {
      release();
      await check();
      return true;
    });
    await expect(registry.cancel(owner, consultaId)).rejects.toMatchObject({
      code: "CAPABILITY_UNAVAILABLE",
    });
  });
  const ref = registry.reserve(owner, "source", ["skill"]);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31000);
  try {
    await expect(
      registry.run(owner, ref.consultaId, "source", ["skill"], async () => undefined),
    ).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  } finally {
    clock.mockRestore();
  }
});
it("R017 exige descoberta, autorização imediatamente antes do envio e correlação exata no Hub", async () => {
  let support = false,
    match = true;
  const methods: string[] = [];
  const fetcher: typeof fetch = async (_url, options) => {
    const { command } = JSON.parse(String(options?.body)) as {
      command: { id: string; method: string; params: unknown };
    };
    methods.push(command.method);
    if (command.method === "sql.cancel")
      expect(command.params).toEqual({ request_id: "original", client_token: "credential" });
    const result =
      command.method === "rpc.discover"
        ? { methods: support ? [{ name: "sql.cancel" }] : [] }
        : { cancelled: true, request_id: match ? "original" : "other" };
    return Response.json({
      mode: "bridge",
      agentId: "agent",
      response: { type: "single", success: true, item: { success: true, id: command.id, result } },
    });
  };
  const hub = new PlugServerRestAdapter("https://hub.test", new SilentTestLogger(), fetcher);
  const beforeSend = vi.fn(async () => {
    methods.push("check");
  });
  const cancel = () =>
    hub.cancelSql({
      requestId: "original",
      accessToken: "jwt",
      agentId: "agent",
      clientToken: "credential",
      beforeSend,
    });
  await expect(cancel()).rejects.toBeDefined();
  expect(methods).toEqual(["rpc.discover"]);
  support = true;
  beforeSend.mockRejectedValueOnce(Error("revoked"));
  await expect(cancel()).rejects.toBeDefined();
  expect(methods).toEqual(["rpc.discover", "rpc.discover"]);
  expect(await cancel()).toBe(true);
  expect(methods.slice(-3)).toEqual(["rpc.discover", "check", "sql.cancel"]);
  match = false;
  expect(await cancel()).toBe(false);
});
