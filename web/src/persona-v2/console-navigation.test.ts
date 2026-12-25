import { describe, expect, it, vi } from "vitest";
import {
  consoleRouteAfterAreaChange,
  gestaoSurfaceAfterSession,
  profileSwitchRequiresLogout,
  readManagementAvailability,
  shouldBlockConsoleNavigation,
} from "./console-navigation";

describe("guarda de navegação do console", () => {
  it("limita a área global à sessão administrativa de gestão", () => {
    const state = {
      logged: true,
      personaId: "",
      personaActive: undefined,
      profile: "management" as const,
    };
    expect(consoleRouteAfterAreaChange("gestao-global", state)).toEqual({ name: "inbox" });
    expect(consoleRouteAfterAreaChange("gestao-global", { ...state, administrator: true })).toBe(
      true,
    );
    expect(
      consoleRouteAfterAreaChange("gestao-global", {
        ...state,
        profile: "client",
        personaId: "abc",
        administrator: true,
      }),
    ).toEqual({ name: "personas" });
  });
  it.each([
    [{ available: true, ownerTokens: true }, true, true],
    [{ available: true, ownerTokens: "true" }, true, false],
    [{ available: true }, true, false],
    [{ available: false, ownerTokens: true }, false, false],
    [null, false, false],
  ] as const)(
    "exige suporte explícito para tokens com %j",
    async (payload, available, ownerTokens) => {
      vi.stubGlobal("fetch", async () => Response.json(payload));
      try {
        expect(await readManagementAvailability()).toEqual({ available, ownerTokens });
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
  it("redireciona acesso direto ao painel de gestão sem emissor de tokens", () => {
    expect(
      consoleRouteAfterAreaChange("tokens", {
        logged: true,
        personaId: "",
        personaActive: undefined,
        profile: "management",
      }),
    ).toEqual({ name: "inbox" });
  });
  it("bloqueia troca de área enquanto processa ou confirma descarte", () => {
    expect(shouldBlockConsoleNavigation(true, false)).toBe(true);
    expect(shouldBlockConsoleNavigation(false, true)).toBe(true);
    expect(shouldBlockConsoleNavigation(false, false)).toBe(false);
  });

  it("encaminha para personas na ausência de seleção, salvo catálogo", () => {
    expect(
      consoleRouteAfterAreaChange("sources", {
        logged: true,
        personaId: "",
        personaActive: undefined,
      }),
    ).toEqual({ name: "personas" });
    expect(
      consoleRouteAfterAreaChange("catalog", {
        logged: true,
        personaId: "",
        personaActive: undefined,
      }),
    ).toBe(true);
    expect(
      consoleRouteAfterAreaChange("personas", {
        logged: true,
        personaId: "",
        personaActive: undefined,
      }),
    ).toBe(true);
  });

  it("encerra sessão na troca de perfil e não carrega a caixa com cookie alheio", () => {
    expect(profileSwitchRequiresLogout("client", "management", true)).toBe(true);
    expect(profileSwitchRequiresLogout("management", "client", true)).toBe(true);
    expect(profileSwitchRequiresLogout("client", "management", false)).toBe(false);
    expect(profileSwitchRequiresLogout("client", "client", true)).toBe(false);
    expect(
      gestaoSurfaceAfterSession({
        logged: true,
        profile: "management",
        sessionProfile: "client",
      }),
    ).toBe("none");
    expect(
      gestaoSurfaceAfterSession({
        logged: true,
        profile: "client",
        sessionProfile: "management",
      }),
    ).toBe("none");
    expect(
      gestaoSurfaceAfterSession({
        logged: false,
        profile: "management",
        sessionProfile: "client",
      }),
    ).toBe("none");
    expect(
      gestaoSurfaceAfterSession({
        logged: true,
        profile: "management",
        sessionProfile: "management",
      }),
    ).toBe("inbox");
    expect(
      gestaoSurfaceAfterSession({
        logged: true,
        profile: "client",
        sessionProfile: "client",
      }),
    ).toBe("client");
  });

  it("permite contas e pedidos Client sem persona e isola a gestão", () => {
    expect(
      consoleRouteAfterAreaChange("accounts", {
        logged: true,
        personaId: "",
        personaActive: undefined,
        profile: "client",
      }),
    ).toBe(true);
    expect(
      consoleRouteAfterAreaChange("inbox", {
        logged: true,
        personaId: "",
        personaActive: undefined,
        profile: "management",
      }),
    ).toBe(true);
    expect(
      consoleRouteAfterAreaChange("tokens", {
        logged: true,
        personaId: "",
        personaActive: undefined,
        profile: "management",
        ownerTokens: true,
      }),
    ).toBe(true);
    expect(
      consoleRouteAfterAreaChange("tokens", {
        logged: true,
        personaId: "",
        personaActive: undefined,
        profile: "client",
      }),
    ).toBe(true);
    expect(
      consoleRouteAfterAreaChange("sources", {
        logged: true,
        personaId: "p1",
        personaActive: true,
        profile: "management",
      }),
    ).toEqual({ name: "inbox" });
    expect(
      consoleRouteAfterAreaChange("public-review", {
        logged: false,
        personaId: "",
        personaActive: undefined,
      }),
    ).toBe(true);
  });

  it("encaminha persona suspensa para a visão geral, salvo áreas permitidas", () => {
    expect(
      consoleRouteAfterAreaChange("training", {
        logged: true,
        personaId: "p1",
        personaActive: false,
      }),
    ).toEqual({ name: "overview" });
    expect(
      consoleRouteAfterAreaChange("history", {
        logged: true,
        personaId: "p1",
        personaActive: false,
      }),
    ).toBe(true);
    expect(
      consoleRouteAfterAreaChange("training", {
        logged: true,
        personaId: "p1",
        personaActive: true,
      }),
    ).toBe(true);
  });
});
