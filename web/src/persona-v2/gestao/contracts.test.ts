import { describe, expect, it } from "vitest";
import { GESTAO_CONTRACT_EXAMPLES, W02_SOURCE_ASSISTANT_MOUNT } from "./contracts";

describe("exemplos congelados de contratos.md", () => {
  it("separa Client próprio, conta adicional e User sem persona", () => {
    expect(GESTAO_CONTRACT_EXAMPLES.clientOwnerSession.actingAccountRef).toBe("acct-matriz");
    expect(GESTAO_CONTRACT_EXAMPLES.clientWithAdditionalSession.actingAccountRef).toBe("acct-sul");
    expect(GESTAO_CONTRACT_EXAMPLES.clientWithAdditionalSession.ownerAccount?.accountRef).toBe(
      "acct-matriz",
    );
    expect(GESTAO_CONTRACT_EXAMPLES.userWithoutPersona.ownerAccount).toBeNull();
    expect(GESTAO_CONTRACT_EXAMPLES.roleLost.code).toBe("ROLE_LOST");
    expect(GESTAO_CONTRACT_EXAMPLES.refreshConsumed.code).toBe("REFRESH_CONSUMED");
  });

  it("deixa ponto de montagem para o assistente W02", () => {
    expect(W02_SOURCE_ASSISTANT_MOUNT).toBe("gestao-source-assistant-mount");
  });
});
