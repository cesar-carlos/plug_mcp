import { describe, expect, it } from "vitest";
import { GESTAO_CONTRACT_EXAMPLES } from "./contracts";
import {
  actingContextLabel,
  clientPermittedAction,
  observedFromRequest,
  ownerPermittedAction,
  pageIsComplete,
  requestListKind,
  requestListMessage,
} from "./next-action";

describe("próxima ação do pedido", () => {
  it("acompanha pendência e não trata página incompleta como ausência", () => {
    expect(
      clientPermittedAction(
        observedFromRequest(GESTAO_CONTRACT_EXAMPLES.pendingRequest, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: false,
          ownerCurrent: true,
          responseLost: false,
        }),
      ),
    ).toBe("follow");
    expect(pageIsComplete(undefined)).toBe(false);
    expect(pageIsComplete({ ...GESTAO_CONTRACT_EXAMPLES.incompletePage, complete: true })).toBe(
      true,
    );
    expect(requestListKind(GESTAO_CONTRACT_EXAMPLES.incompletePage)).toBe("incomplete");
    expect(requestListMessage("incomplete")).toMatch(/não significa ausência/);
    expect(requestListMessage("empty")).toMatch(/Não há pedidos/);
    expect(requestListMessage("filtered")).toMatch(/filtros atuais/);
    expect(
      clientPermittedAction(
        observedFromRequest(undefined, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: false,
          ownerCurrent: true,
          responseLost: false,
          filtersActive: true,
        }),
      ),
    ).toBe("none");
    expect(
      clientPermittedAction(
        observedFromRequest(undefined, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: false,
          ownerCurrent: true,
          responseLost: false,
        }),
      ),
    ).toBe("request");
  });

  it("interrompe 403 isolado e histórico aprovado sem vínculo", () => {
    expect(
      clientPermittedAction(
        observedFromRequest(GESTAO_CONTRACT_EXAMPLES.forbiddenIsolated, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: false,
          ownerCurrent: true,
          responseLost: false,
        }),
      ),
    ).toBe("stop");
    expect(
      clientPermittedAction(
        observedFromRequest(GESTAO_CONTRACT_EXAMPLES.approvedWithoutAccess, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: true,
          ownerCurrent: true,
          responseLost: false,
        }),
      ),
    ).toBe("reopen");
  });

  it("exige confirmação do proprietário atual e confere tentativa perdida", () => {
    expect(
      ownerPermittedAction(
        observedFromRequest(GESTAO_CONTRACT_EXAMPLES.pendingRequest, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: false,
          ownerCurrent: true,
          responseLost: false,
        }),
      ),
    ).toBe("approve");
    expect(
      ownerPermittedAction(
        observedFromRequest(GESTAO_CONTRACT_EXAMPLES.pendingRequest, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: false,
          ownerCurrent: false,
          responseLost: false,
        }),
      ),
    ).toBe("stop");
    expect(
      ownerPermittedAction(
        observedFromRequest(GESTAO_CONTRACT_EXAMPLES.pendingRequest, {
          accountStatus: "active",
          pageComplete: true,
          resendAllowed: false,
          reopenAllowed: false,
          ownerCurrent: true,
          responseLost: true,
        }),
      ),
    ).toBe("check_attempt");
  });

  it("mostra em nome de quem a pessoa age sem substituir o responsável", () => {
    expect(
      actingContextLabel({
        profile: "client",
        actorName: "Titular",
        ownerName: "Titular",
        actingName: "Titular",
        actingIsOwner: true,
      }),
    ).toBe("Cliente · Titular");
    expect(
      actingContextLabel({
        profile: "client",
        actorName: "Ana Matriz",
        ownerName: "Matriz",
        actingName: "Filial Sul",
        actingIsOwner: false,
      }),
    ).toContain("agindo como Filial Sul");
    expect(
      actingContextLabel({
        profile: "management",
        actorName: "Lia User",
        ownerName: null,
        actingName: null,
        actingIsOwner: true,
      }),
    ).toContain("Gestão do servidor");
  });
});
