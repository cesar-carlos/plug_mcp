import { describe, expect, it, vi } from "vitest";
import { PersonaTemporarySetups } from "../../../src/application/persona-v2/setup.js";
import type { PersonaAdministration } from "../../../src/application/persona-v2/administration.js";
import type { PersonaMaintenance } from "../../../src/application/persona-v2/maintenance.js";
import type { PersonaOwnerDelegation } from "../../../src/application/persona-v2/owner-delegation.js";
import type { PersonaServices } from "../../../src/domain/ports/persona-v2.port.js";
import type { PersonaSetup } from "../../../src/domain/ports/persona-security.port.js";
import { PersonaV2Error } from "../../../src/domain/persona-v2/model.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));

describe("PersonaTemporarySetups sessão", () => {
  it("revoga o refresh da sessão temporária no hub ao encerrar o setup", async () => {
    const code = crypto.randomToken(32);
    const csrf = crypto.randomToken(32);
    const setup: PersonaSetup = {
      hash: crypto.sha256Hex(code),
      identity: {
        personaId: "11111111-1111-4111-8111-111111111111",
        tokenId: "22222222-2222-4222-8222-222222222222",
        tokenVersion: 1,
        personaVersion: 1,
      },
      delegationVersion: 1,
      purpose: "source_create",
      csrfHash: crypto.sha256Hex(csrf),
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    };
    const admin = {
      login: vi.fn(async () => ({
        sessionId: crypto.randomToken(32),
        expiresAt: new Date(Date.now() + 60_000),
      })),
      validateSession: vi.fn(async () => {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Responsável divergente.");
      }),
      endSession: vi.fn(async (sessionId: string) => {
        expect(sessionId).toMatch(/^[A-Za-z0-9_-]{43}$/);
        return { local: true as const, remote: "revoked" as const };
      }),
      logout: vi.fn(),
    };
    const setups = new PersonaTemporarySetups(
      {
        crypto,
        now: () => new Date(),
        repository: {
          transaction: async (
            _locks: unknown,
            fn: (tx: { security: { setup: () => Promise<PersonaSetup> } }) => Promise<unknown>,
          ) => fn({ security: { setup: async () => setup } }),
        },
      } as unknown as PersonaServices,
      {} as PersonaOwnerDelegation,
      admin as unknown as PersonaAdministration,
      {} as PersonaMaintenance,
      "https://console.example",
    );
    await expect(
      setups.complete(code, csrf, { email: "owner@example.com", password: "secret" }, {}),
    ).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
    expect(admin.login).toHaveBeenCalledOnce();
    expect(admin.endSession).toHaveBeenCalledOnce();
    expect(admin.logout).not.toHaveBeenCalled();
  });
});
