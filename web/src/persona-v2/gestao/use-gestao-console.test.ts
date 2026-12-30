import { ConsoleRequestError } from "../model";
import { effectScope, ref } from "vue";
import { describe, expect, it } from "vitest";
import { createFixtureGestaoPort } from "./adapter";
import { GESTAO_CONTRACT_EXAMPLES } from "./contracts";
import { useGestaoConsole } from "./use-gestao-console";
import type { GestaoPort } from "./types";

function setup(port: GestaoPort = createFixtureGestaoPort()): {
  scope: ReturnType<typeof effectScope>;
  gestao: ReturnType<typeof useGestaoConsole>;
  calls: string[];
} {
  const calls: string[] = [];
  const originalDecide = port.decide.bind(port);
  const originalPublic = port.decidePublicLink.bind(port);
  port.decide = async (intent) => {
    calls.push("decide");
    return originalDecide(intent);
  };
  port.decidePublicLink = async (handle, intent) => {
    calls.push("decidePublicLink");
    return originalPublic(handle, intent);
  };
  const scope = effectScope();
  const gestao = scope.run(() =>
    useGestaoConsole(port, async (action) => action(), ref("management"), ref(true)),
  );
  if (!gestao) {
    throw new Error("composable de gestão não foi criado");
  }
  return { scope, gestao, calls };
}

describe("caixa autenticada e revisão pública", () => {
  it("encerra rascunho da sessão sem reaproveitar senha ou decisão", () => {
    const { scope, gestao } = setup();
    gestao.state.additionalPassword = "segredo-local";
    gestao.beginDecision(GESTAO_CONTRACT_EXAMPLES.pendingRequest, "approve");
    gestao.discardInFlight();
    expect(gestao.state.additionalPassword).toBe("");
    expect(gestao.state.pendingDecision).toBeNull();
    expect(gestao.dirty.value).toBe(false);
    scope.stop();
  });

  it("logout local conserva o handle só na rota pública e zera ao sair", () => {
    const { scope, gestao } = setup();
    gestao.state.publicReview = { ...GESTAO_CONTRACT_EXAMPLES.publicReview };
    gestao.reset();
    expect(gestao.state.publicReview?.handle).toBe(GESTAO_CONTRACT_EXAMPLES.publicReview.handle);
    expect(gestao.state.session).toBeNull();
    gestao.clearPublicReview();
    expect(gestao.state.publicReview).toBeNull();
    scope.stop();
  });

  it("decisão autenticada usa decide depois de zerar a revisão pública", async () => {
    const { scope, gestao, calls } = setup();
    gestao.state.publicReview = { ...GESTAO_CONTRACT_EXAMPLES.publicReview };
    gestao.beginDecision(GESTAO_CONTRACT_EXAMPLES.pendingRequest, "approve");
    await gestao.confirmDecision();
    expect(calls[0]).toBe("decidePublicLink");
    gestao.clearPublicReview();
    calls.length = 0;
    gestao.beginDecision(GESTAO_CONTRACT_EXAMPLES.pendingRequest, "approve");
    await gestao.confirmDecision();
    expect(calls).toEqual(["decide"]);
    expect(gestao.state.publicReview).toBeNull();
    scope.stop();
  });

  it("não exporta POST de decisão pública sem diálogo", () => {
    const { scope, gestao } = setup();
    expect("confirmPublicDecision" in gestao).toBe(false);
    scope.stop();
  });
});

it("retira ações antigas após resposta perdida e não repete o envio", async () => {
  const port = createFixtureGestaoPort();
  let submissions = 0;
  port.submitRequest = () => {
    submissions++;
    return Promise.reject(new ConsoleRequestError("Incerto", "RESPONSE_UNCONFIRMED", 0));
  };
  const { gestao, scope } = setup(port);
  await gestao.loadClientSurface();
  expect(gestao.state.clientPage).not.toBeNull();
  const agentId = crypto.randomUUID();
  await expect(gestao.submitClientAction(undefined, agentId, "request")).rejects.toMatchObject({
    code: "RESPONSE_UNCONFIRMED",
  });
  expect(gestao.state.clientPage).toBeNull();
  expect(gestao.clientFilters.value.agentId).toBe(agentId);
  expect(gestao.state.clientNotice).toContain("Aplicar filtros");
  await gestao.loadClientSurface();
  expect(submissions).toBe(1);
  scope.stop();
});
it("descarta a resposta antiga da caixa depois de trocar de página", async () => {
  const port = createFixtureGestaoPort();
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  port.listInbox = async (filters) => {
    if (!filters.cursor) await first;
    return { filters, items: [], complete: true, nextCursor: null };
  };
  const { gestao, scope } = setup(port);
  const pending = gestao.loadInbox();
  gestao.inboxFilters.value = { ...gestao.inboxFilters.value, cursor: "2" };
  await gestao.loadInbox();
  release();
  await pending;
  expect(gestao.state.inboxPage?.filters.cursor).toBe("2");
  scope.stop();
});
