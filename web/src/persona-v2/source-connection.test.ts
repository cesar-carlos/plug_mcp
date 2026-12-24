import { describe, expect, it } from "vitest";
import {
  frozenFiscalSummary,
  frozenHolderContinuation,
  frozenPendingContext,
  frozenSimulationAttempts,
  frozenSimulationContexts,
  frozenSulContext,
  frozenVendasSimilar,
  frozenVendasSummary,
  SOURCE_CONNECTION_EXAMPLE_IDS,
} from "./source-connection-examples";
import {
  allowsRetryAfterSuccess,
  applyCompatibleAgent,
  canCommitPreview,
  clearHolderCredentials,
  connectionContextKey,
  connectionIdentityKey,
  connectionPhase,
  connectionStepCopy,
  discardOnSessionKindChange,
  distinctDatabasesOnSameAgent,
  emptyHolderCredentials,
  enterCorrectAccountLabel,
  hubLinkTokenPresent,
  isConnectionIdentitySwitch,
  namesakeIsNotDuplicate,
  neverFillClientFromEmail,
  parseSourceConnectionContext,
  phaseFromAccessState,
  previewExpired,
  recalledConnectionAttempt,
  registrationGrantsAccess,
  rememberConnectionAttempt,
  resultHeading,
  shouldResendRegistration,
  similarSourcesForPreview,
  SOURCE_CONNECTION_HANDOFF_KEY,
  writeSourceConnectionHandoff,
  type SourceConnectionDraft,
} from "./source-connection";
import { emptySourceForm } from "./source-form";

const memoryStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear(): void {
      values.clear();
    },
    getItem(key: string): string | null {
      return values.get(key) ?? null;
    },
    key(index: number): string | null {
      return [...values.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      values.delete(key);
    },
    setItem(key: string, value: string): void {
      values.set(key, value);
    },
  };
};

describe("assistente de conexão W02", () => {
  it("reusa o cadastro compatível sem contexto de W01", () => {
    expect(
      connectionPhase({
        context: undefined,
        replacing: false,
        sessionKind: "responsible",
      }),
    ).toBe("compatible");
    expect(
      connectionPhase({
        context: frozenSulContext,
        replacing: true,
        sessionKind: "responsible",
      }),
    ).toBe("compatible");
  });

  it("não exige copiar o ID do agente selecionado", () => {
    const form = emptySourceForm();
    applyCompatibleAgent(form, SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent);
    expect(form.agentId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent);
    expect(frozenSulContext.agentId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent);
  });

  it("cobre os estados da simulação", () => {
    expect(resultHeading("saved", "Filial Sul")).toBe("Base conectada");
    expect(resultHeading("waiting_decision", "Filial Sul")).toBe("Aguardar a decisão");
    expect(resultHeading("wrong_account", "Filial Sul")).toBe("Entrar com a Filial Sul");
    expect(resultHeading("revoked", "Filial Sul")).toBe("Cadastro interrompido");
    expect(resultHeading("uncertain", "Filial Sul")).toBe("Conferir resultado");
    expect(resultHeading("existing", "Filial Sul")).toBe("Abrir base existente");
    expect(
      connectionPhase({
        context: frozenSimulationContexts.pending,
        replacing: false,
        sessionKind: "responsible",
        attempt: frozenSimulationAttempts.pending,
      }),
    ).toBe("waiting_decision");
    expect(
      connectionPhase({
        context: frozenSulContext,
        replacing: false,
        sessionKind: "responsible",
        attempt: frozenSimulationAttempts.wrong_account,
      }),
    ).toBe("wrong_account");
    expect(
      connectionPhase({
        context: frozenSimulationContexts.revoked,
        replacing: false,
        sessionKind: "responsible",
        attempt: frozenSimulationAttempts.revoked,
      }),
    ).toBe("revoked");
    expect(
      connectionPhase({
        context: frozenSulContext,
        replacing: false,
        sessionKind: "responsible",
        attempt: frozenSimulationAttempts.lost_response,
      }),
    ).toBe("uncertain");
    expect(
      connectionPhase({
        context: frozenSulContext,
        replacing: false,
        sessionKind: "responsible",
        attempt: frozenSimulationAttempts.existing,
      }),
    ).toBe("existing");
    expect(
      connectionPhase({
        context: frozenSulContext,
        replacing: false,
        sessionKind: "responsible",
        attempt: frozenSimulationAttempts.approved,
      }),
    ).toBe("saved");
    expect(shouldResendRegistration("uncertain")).toBe(false);
    expect(allowsRetryAfterSuccess("saved")).toBe(false);
    expect(registrationGrantsAccess("saved")).toBe(false);
  });

  it("interrompe conta Matriz versus Filial Sul sem trocar o responsável", () => {
    expect(enterCorrectAccountLabel("Filial Sul")).toBe("Entrar com a Filial Sul");
    const steps = connectionStepCopy("wrong_account", "Filial Sul");
    expect(steps[2]?.state).toBe("stop");
    expect(steps[2]?.text).toContain("não é Filial Sul");
    expect(frozenSimulationAttempts.wrong_account.authenticatedAccountLabel).toBe("Matriz");
    expect(frozenHolderContinuation.personaName).toBe(frozenSulContext.personaName);
  });

  it("trata duplicidade pela identidade física, conta e vínculo, não pelo nome", () => {
    expect(
      similarSourcesForPreview(
        [
          frozenVendasSimilar,
          {
            ...frozenVendasSimilar,
            id: "other",
            physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.fiscalIdentity,
          },
        ],
        frozenVendasSummary,
        SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent,
      ),
    ).toEqual([frozenVendasSimilar]);
    expect(
      namesakeIsNotDuplicate(frozenVendasSimilar, {
        ...frozenVendasSimilar,
        physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.fiscalIdentity,
      }),
    ).toBe(true);
  });

  it("permite duas bases distintas no mesmo agente (V06)", () => {
    expect(
      distinctDatabasesOnSameAgent(
        {
          agentId: SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent,
          physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.vendasIdentity,
        },
        {
          agentId: SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent,
          physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.fiscalIdentity,
        },
      ),
    ).toBe(true);
    expect(frozenFiscalSummary.physicalIdentity).not.toBe(frozenVendasSummary.physicalIdentity);
  });

  it("só o responsável confirma a prévia vigente e recusa revogação", () => {
    const preview = frozenSimulationAttempts.existing.preview;
    expect(preview).toBeDefined();
    expect(
      canCommitPreview({
        phase: "preview",
        sessionKind: "responsible",
        preview,
        now: Date.parse("2026-12-22T21:00:00.000Z"),
      }),
    ).toBe(true);
    expect(
      canCommitPreview({
        phase: "preview",
        sessionKind: "source_holder",
        preview,
        now: Date.parse("2026-12-22T21:00:00.000Z"),
      }),
    ).toBe(false);
    expect(
      canCommitPreview({
        phase: "revoked",
        sessionKind: "responsible",
        preview,
        now: Date.parse("2026-12-22T21:00:00.000Z"),
      }),
    ).toBe(false);
    expect(previewExpired(preview!, Date.parse("2026-12-22T21:31:00.000Z"))).toBe(true);
  });

  it("não preenche Client por e-mail nem mostra token do vínculo do hub", () => {
    expect(
      neverFillClientFromEmail(SOURCE_CONNECTION_EXAMPLE_IDS.sulClient, "matriz@example.test"),
    ).toEqual({
      clientId: SOURCE_CONNECTION_EXAMPLE_IDS.sulClient,
      email: "matriz@example.test",
    });
    expect(hubLinkTokenPresent({ clientToken: "tecnico" })).toBe(false);
    expect(hubLinkTokenPresent({ hubClientToken: "vinculo" })).toBe(true);
    expect(hubLinkTokenPresent({ hasClientToken: true })).toBe(true);
  });

  it("separa titulares e limpa segredos na troca de sessão (V24)", () => {
    const credentials = emptyHolderCredentials();
    credentials.clientToken = "token-tecnico";
    expect(discardOnSessionKindChange("responsible", "source_holder", credentials)).toBe(true);
    expect(credentials).toEqual(emptyHolderCredentials());
    const again = emptyHolderCredentials();
    again.password = "x";
    expect(discardOnSessionKindChange("source_holder", "source_holder", again)).toBe(false);
    expect(again.password).toBe("x");
    clearHolderCredentials(again);
    expect(again.password).toBe("");
  });

  it("recupera só o attemptId após recarga, sem segredo", () => {
    const storage = memoryStorage();
    rememberConnectionAttempt(storage, frozenSulContext.personaId, "attempt-1");
    expect(recalledConnectionAttempt(storage, frozenSulContext.personaId)).toBe("attempt-1");
    expect(JSON.stringify(storage)).not.toContain("token");
    writeSourceConnectionHandoff(storage, frozenSulContext);
    expect(storage.getItem(SOURCE_CONNECTION_HANDOFF_KEY)).toContain("Filial Sul");
    expect(parseSourceConnectionContext({ email: "a@b.c" })).toBeUndefined();
    expect(parseSourceConnectionContext(frozenPendingContext)?.accessState).toBe("pending");
    expect(connectionContextKey(frozenSulContext)).not.toBe(
      connectionContextKey(frozenPendingContext),
    );
    expect(connectionIdentityKey(frozenSulContext)).toBe(
      connectionIdentityKey(frozenPendingContext),
    );
    expect(connectionIdentityKey(undefined)).toBe("");
    expect(isConnectionIdentitySwitch("", connectionIdentityKey(frozenSulContext))).toBe(false);
    expect(
      isConnectionIdentitySwitch(
        connectionIdentityKey(frozenSulContext),
        `${frozenSulContext.personaId}:account-matriz:${frozenSulContext.agentId}`,
      ),
    ).toBe(true);
  });

  it("pedido pendente não avança para credenciais", () => {
    expect(phaseFromAccessState("pending")).toBe("waiting_decision");
    expect(phaseFromAccessState("none")).toBe("need_request");
    expect(phaseFromAccessState("approved")).toBe("holder_entry");
    const draft: SourceConnectionDraft = {
      name: "Vendas",
      purpose: "Uso",
      environment: "produção",
      dialect: "mssql",
    };
    expect(draft.dialect).toBe("mssql");
  });
});
