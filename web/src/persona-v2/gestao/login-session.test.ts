import { describe, expect, it } from "vitest";
import { GESTAO_CONTRACT_EXAMPLES } from "./contracts";
import { sessionFromLoginResponse } from "./login-session";

describe("sessão após login", () => {
  it("login legado sem actor não coloca e-mail em claro em emailMasked", () => {
    const typedEmail = "claro@exemplo.test";
    const session = sessionFromLoginResponse(
      {
        profile: "client",
        actor: {
          kind: "client",
          id: "",
          displayName: "",
          emailMasked: "",
          status: "active",
          role: "none",
        },
        ownerAccount: null,
        additionalAccounts: [],
        actingAccountRef: null,
        csrfToken: "csrf-legacy",
        expiresAt: GESTAO_CONTRACT_EXAMPLES.clientOwnerSession.expiresAt,
      },
      "client",
    );
    expect(session.actor.emailMasked).toBe("");
    expect(session.actor.emailMasked).not.toBe(typedEmail);
    expect(session.actor.displayName).not.toBe(typedEmail);
  });
});
