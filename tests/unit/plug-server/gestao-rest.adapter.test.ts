import { describe, expect, it, vi } from "vitest";
import { GestaoRestAdapter } from "../../../src/infrastructure/plug-server/gestao-rest.adapter.js";
import { SilentTestLogger } from "../../helpers/silent-logger.js";

const logger = new SilentTestLogger();

describe("GestaoRestAdapter", () => {
  it("não encaminha Set-Cookie do hub e não usa caminho genérico", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      expect(String(url)).toBe("https://hub.example/api/v1/auth/login");
      return new Response(JSON.stringify({ accessToken: "access", refreshToken: "refresh" }), {
        status: 200,
        headers: { "set-cookie": "hub=secret; HttpOnly", "content-type": "application/json" },
      });
    });
    const adapter = new GestaoRestAdapter("https://hub.example/", logger, fetchImpl);
    const tokens = await adapter.login("gestao", "user@example.com", "secret");
    expect(tokens).toEqual({ accessToken: "access", refreshToken: "refresh" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.warnings)).toContain("gestao hub cookie ignored");
    expect(JSON.stringify(logger.warnings)).not.toContain("secret");
    expect(JSON.stringify(logger.warnings)).not.toContain("user@example.com");
  });

  it("trata 204 de refresh como incompleto e não inventa token", async () => {
    const adapter = new GestaoRestAdapter("https://hub.example/", logger, async () => {
      return new Response(null, { status: 204, headers: { "set-cookie": "hub=secret" } });
    });
    await expect(adapter.refresh("gestao", "old-refresh")).resolves.toEqual({
      outcome: "incomplete",
    });
  });

  it("mapeia falha de login sem vazar existência da conta", async () => {
    const adapter = new GestaoRestAdapter("https://hub.example/", logger, async () => {
      return new Response(JSON.stringify({ error: { code: "CLIENT_NOT_ACTIVE" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    });
    await expect(adapter.login("client", "a@b.c", "x")).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
      message: "Não foi possível entrar.",
    });
  });

  it("projeta perfil User mínimo sem e-mail", async () => {
    const adapter = new GestaoRestAdapter("https://hub.example/", logger, async () => {
      return new Response(
        JSON.stringify({
          user: { id: "user-1", email: "private@example.com", status: "active", role: "admin" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    await expect(adapter.profile("gestao", "access")).resolves.toEqual({
      kind: "gestao",
      userId: "user-1",
      active: true,
      admin: true,
    });
  });
});
