import { effectScope, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { ConsoleRequestError } from "./model";
import {
  frozenPendingContext,
  frozenPreview,
  frozenSulContext,
  frozenVendasSource,
  SOURCE_CONNECTION_EXAMPLE_IDS,
} from "./source-connection-examples";
import {
  rememberConnectionAttempt,
  SOURCE_CONNECTION_CODES,
  type SourceAttemptRecord,
} from "./source-connection";
import type { SourceConnectionClient } from "./source-connection-client";
import { useSourceConnection } from "./use-source-connection";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

function memoryStorage(): Storage {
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
}

function setup(
  overrides: {
    client?: Partial<SourceConnectionClient>;
    resumeAttemptId?: string;
    now?: number;
    contextReady?: boolean;
  } = {},
) {
  const scope = effectScope();
  const context = ref<typeof frozenSulContext | undefined>(
    overrides.contextReady === false ? undefined : frozenSulContext,
  );
  const replacing = ref(false);
  const storage = memoryStorage();
  const load = vi.fn(async () => undefined);
  const run = async (action: () => Promise<void>): Promise<void> => {
    await action();
  };
  const verify = vi.fn(async (): Promise<SourceAttemptRecord> => ({
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved,
    status: "preview",
    preview: frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved),
  }));
  const commit = vi.fn(async (): Promise<SourceAttemptRecord> => ({
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved,
    status: "saved",
    sourceId: frozenVendasSource.id,
    fonte: frozenVendasSource,
  }));
  const readAttempt = vi.fn(async (): Promise<SourceAttemptRecord> => ({
    attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
    status: "saved",
    sourceId: frozenVendasSource.id,
    fonte: frozenVendasSource,
  }));
  const client: SourceConnectionClient = {
    verify,
    commit,
    readAttempt,
    listAttempts: vi.fn(async () => []),
    ...overrides.client,
  };
  const state = scope.run(() =>
    useSourceConnection({
      api: vi.fn(),
      run,
      personaId: () => frozenSulContext.personaId,
      context: () => context.value,
      resumeAttemptId: () => overrides.resumeAttemptId,
      replacing: () => replacing.value,
      load,
      storage,
      now: () => overrides.now ?? Date.parse("2026-12-22T21:00:00.000Z"),
      createAttemptId: () => SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved,
      client,
    }),
  )!;
  return {
    scope,
    context,
    replacing,
    storage,
    load,
    client,
    verify,
    commit,
    readAttempt,
    ...state,
  };
}

describe("fluxo do assistente de conexão", () => {
  it("titular informa o token uma vez, responsável confirma e abre a fonte", async () => {
    const state = setup();
    state.switchSessionKind("source_holder");
    state.draft.name = "Vendas";
    state.draft.purpose = "Consulta de vendas da filial";
    state.holder.email = "sul@example.test";
    state.holder.password = "segredo";
    state.holder.clientToken = "token-tecnico";
    await state.requestPreview();
    expect(state.holder.clientToken).toBe("");
    expect(state.phase.value).toBe("holder_entry");
    state.switchSessionKind("responsible");
    expect(state.phase.value).toBe("preview");
    expect(state.preview.value?.summary.database).toBe("vendas_sul");
    await state.confirmRegistration();
    expect(state.savedSource.value?.id).toBe(frozenVendasSource.id);
    expect(state.phase.value).toBe("saved");
    expect(state.load).toHaveBeenCalledOnce();
    expect(state.client.commit).toHaveBeenCalledTimes(1);
    state.scope.stop();
  });

  it("conta errada interrompe antes de gravar e pede a conta certa (V06)", async () => {
    const state = setup({
      client: {
        verify: vi.fn(async () => {
          throw new ConsoleRequestError(
            "Conta autenticada divergente",
            SOURCE_CONNECTION_CODES.accountMismatch,
            409,
          );
        }),
      },
    });
    state.switchSessionKind("source_holder");
    state.holder.clientToken = "token-matriz";
    state.holder.email = "matriz@example.test";
    state.holder.password = "x";
    await expect(state.requestPreview()).rejects.toThrow("Conta autenticada divergente");
    expect(state.phase.value).toBe("wrong_account");
    expect(state.holder.clientToken).toBe("");
    expect(state.commit).not.toHaveBeenCalled();
    state.scope.stop();
  });

  it("revogação confirmada impede a gravação", async () => {
    const state = setup({
      client: {
        commit: vi.fn(async () => {
          throw new ConsoleRequestError("Acesso revogado", SOURCE_CONNECTION_CODES.revoked, 403);
        }),
      },
    });
    state.attempt.value = {
      attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptRevoked,
      status: "preview",
      preview: frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptRevoked),
    };
    await expect(state.confirmRegistration()).rejects.toThrow("Acesso revogado");
    expect(state.phase.value).toBe("revoked");
    expect(state.holder.clientToken).toBe("");
    state.scope.stop();
  });

  it("resposta perdida oferece Conferir resultado e nunca reenvia (V06)", async () => {
    const state = setup({
      client: {
        commit: vi.fn(async () => {
          throw new ConsoleRequestError(
            "Não foi possível confirmar o resultado.",
            "RESPONSE_UNCONFIRMED",
            0,
          );
        }),
      },
    });
    state.attempt.value = {
      attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
      status: "preview",
      preview: frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost),
    };
    await expect(state.confirmRegistration()).rejects.toBeInstanceOf(ConsoleRequestError);
    expect(state.phase.value).toBe("uncertain");
    await state.requestPreview();
    expect(state.verify).not.toHaveBeenCalled();
    await state.confirmRegistration();
    expect(state.client.commit).toHaveBeenCalledTimes(1);
    await state.checkResult();
    expect(state.readAttempt).toHaveBeenCalledWith(
      frozenSulContext.personaId,
      SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
    );
    expect(state.phase.value).toBe("saved");
    state.scope.stop();
  });

  it("recupera a tentativa após recarga pelo attemptId", async () => {
    const state = setup({ resumeAttemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost });
    expect(state.phase.value).toBe("uncertain");
    await state.checkResult();
    expect(state.savedSource.value?.id).toBe(frozenVendasSource.id);
    expect(state.phase.value).toBe("saved");
    state.scope.stop();
  });

  it("descarta credenciais e resposta em voo ao trocar contexto (V12)", async () => {
    const state = setup();
    const pending = deferred<SourceAttemptRecord>();
    state.verify.mockImplementationOnce(() => pending.promise);
    state.switchSessionKind("source_holder");
    state.holder.clientToken = "segredo-em-voo";
    state.holder.email = "sul@example.test";
    state.holder.password = "x";
    const running = state.requestPreview();
    state.context.value = {
      ...frozenSulContext,
      accountRef: "account-matriz",
      accountLabel: "Matriz",
      expectedClientId: SOURCE_CONNECTION_EXAMPLE_IDS.matrizClient,
    };
    expect(state.holder.clientToken).toBe("");
    expect(state.attempt.value).toBeUndefined();
    pending.resolve({
      attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved,
      status: "preview",
      preview: frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved),
    });
    await running;
    expect(state.preview.value).toBeUndefined();
    expect(state.phase.value).toBe("holder_entry");
    state.scope.stop();
  });

  it("duas prévias distintas no mesmo agente não se misturam", async () => {
    const state = setup();
    state.switchSessionKind("source_holder");
    state.holder.email = "sul@example.test";
    state.holder.password = "x";
    state.holder.clientToken = "token-vendas";
    await state.requestPreview();
    const first = state.preview.value?.summary.physicalIdentity;
    state.verify.mockResolvedValueOnce({
      attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptFiscal,
      status: "preview",
      preview: frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptFiscal, {
        ...frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptFiscal).summary,
        database: "fiscal_sul",
        physicalIdentity: SOURCE_CONNECTION_EXAMPLE_IDS.fiscalIdentity,
      }),
    });
    state.clearConnection();
    state.switchSessionKind("source_holder");
    state.holder.email = "sul@example.test";
    state.holder.password = "x";
    state.holder.clientToken = "token-fiscal";
    await state.requestPreview();
    expect(first).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.vendasIdentity);
    expect(state.preview.value?.summary.physicalIdentity).toBe(
      SOURCE_CONNECTION_EXAMPLE_IDS.fiscalIdentity,
    );
    expect(state.preview.value?.attemptId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.attemptFiscal);
    state.scope.stop();
  });

  it("retoma a tentativa quando o contexto combinado chega depois da montagem", async () => {
    const state = setup({
      contextReady: false,
      resumeAttemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
    });
    expect(state.attempt.value).toBeUndefined();
    expect(state.phase.value).toBe("compatible");
    state.context.value = frozenSulContext;
    expect(state.attempt.value?.attemptId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost);
    expect(state.phase.value).toBe("uncertain");
    await state.requestPreview();
    expect(state.verify).not.toHaveBeenCalled();
    await state.checkResult();
    expect(state.readAttempt).toHaveBeenCalledWith(
      frozenSulContext.personaId,
      SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
    );
    expect(state.phase.value).toBe("saved");
    state.scope.stop();
  });

  it("relê o attemptId do sessionStorage na chegada atrasada, sem nova intenção", async () => {
    const state = setup({ contextReady: false });
    rememberConnectionAttempt(
      state.storage,
      frozenSulContext.personaId,
      SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
    );
    expect(state.phase.value).toBe("compatible");
    state.context.value = frozenSulContext;
    expect(state.phase.value).toBe("uncertain");
    expect(state.attempt.value?.attemptId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost);
    await state.requestPreview();
    expect(state.verify).not.toHaveBeenCalled();
    state.scope.stop();
  });

  it("preserva a conferência quando só o estado do pedido muda", () => {
    const state = setup({ resumeAttemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost });
    expect(state.phase.value).toBe("uncertain");
    state.context.value = frozenPendingContext;
    expect(state.phase.value).toBe("uncertain");
    expect(state.attempt.value?.attemptId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost);
    state.scope.stop();
  });

  it("troca só de sessão anula a verificação em voo e limpa o segredo", async () => {
    const state = setup();
    const pending = deferred<SourceAttemptRecord>();
    state.verify.mockImplementationOnce(() => pending.promise);
    state.switchSessionKind("source_holder");
    state.holder.clientToken = "segredo-em-voo";
    state.holder.email = "sul@example.test";
    state.holder.password = "x";
    const running = state.requestPreview();
    state.switchSessionKind("responsible");
    expect(state.holder.clientToken).toBe("");
    pending.resolve({
      attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved,
      status: "preview",
      preview: frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved),
    });
    await running;
    expect(state.preview.value).toBeUndefined();
    expect(state.attempt.value).toBeUndefined();
    state.scope.stop();
  });
});
