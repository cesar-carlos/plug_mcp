import { afterEach, expect, it, vi } from "vitest";
import { clientRpc } from "../../../src/infrastructure/plug-server/gestao-client-rpc.js";
afterEach(() => vi.unstubAllGlobals());
it("F04/F07 reconhece a resposta normalizada do Hub e recusa agente, correlação e erro divergentes sem reenvio", async () => {
  let variant = "ok";
  const send = vi.fn(async (_url: URL, options: RequestInit) => {
    const { command } = JSON.parse(String(options.body)) as { command: { id: string } };
    expect(options.redirect).toBe("error");
    return Response.json({
      mode: "bridge",
      agentId: variant === "other" ? "other" : "fixture",
      requestId: "trace",
      response: {
        type: "single",
        success: true,
        item: {
          success: true,
          id: variant === "id" ? "other" : command.id,
          result: { methods: [] },
          ...(variant === "conflict" ? { error: { message: "private" } } : {}),
        },
      },
    });
  });
  vi.stubGlobal("fetch", send);
  const call = () => clientRpc("https://hub.test", "secret", "fixture", "rpc.discover", {});
  await expect(call()).resolves.toEqual({ methods: [] });
  for (variant of ["other", "id", "conflict"])
    await expect(call()).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
  expect(send).toHaveBeenCalledTimes(4);
});
