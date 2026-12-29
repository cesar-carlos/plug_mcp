import { effectScope, reactive } from "vue";
import { expect, it, vi } from "vitest";
import { useKnowledgeSearch, type KnowledgeSearchProps } from "./use-knowledge-search";

function setup() {
  const scope = effectScope();
  let finish!: (value: unknown) => void;
  const response = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const requests: { name: string; args: unknown }[] = [];
  const emit = vi.fn();
  const props = reactive<KnowledgeSearchProps>({
    async call<T>(name: string, args: unknown) {
      requests.push({ name, args });
      return (await response) as T;
    },
    run: async (action) => action(() => true),
    invalidate: vi.fn(),
    failEpoch: 0,
  });
  const state = scope.run(() => useKnowledgeSearch(props, emit))!;
  const results = [
    { publicationId: "p2", relevance: 80, score: 1 },
    { publicationId: "p1", relevance: 70, score: 1 },
  ];
  return { scope, state, props, requests, emit, results, finish };
}

it("preserva a ordem do servidor e invalida os resultados ao editar a pergunta", async () => {
  const { scope, state, props, requests, emit, results, finish } = setup();
  try {
    state.question.value = "   ";
    await state.search();
    expect(requests).toHaveLength(0);
    state.question.value = " Vendas por UF ";
    const first = state.search();
    await state.search();
    expect(state.loading.value).toBe(true);
    expect(requests).toEqual([{ name: "buscar_contexto", args: { pergunta: "Vendas por UF" } }]);
    finish({ matches: results, complete: true });
    await first;
    expect(state.tied.value).toBe(false);
    expect(state.loading.value).toBe(false);
    expect(state.matches.value).toEqual(results);
    state.question.value = "Vendas por vendedor";
    expect(state.matches.value).toEqual([]);
    expect(emit).toHaveBeenLastCalledWith("status", "");
    expect(props.invalidate).toHaveBeenCalledTimes(3);
  } finally {
    scope.stop();
  }
});

it("explica empate apenas com relevância informada e limpa a lista após uma falha", async () => {
  const { scope, state, props, results, finish } = setup();
  try {
    state.question.value = "Margem";
    finish({ matches: results.map((match) => ({ ...match, relevance: 42 })), complete: true });
    await state.search();
    expect(state.tied.value).toBe(true);
    props.failEpoch++;
    expect(state.tied.value).toBe(false);
    expect(state.matches.value).toEqual([]);
    props.call = async <T>() => ({ matches: [{}, {}], complete: true }) as T;
    await state.search();
    expect(state.tied.value).toBe(false);
  } finally {
    scope.stop();
  }
});

it.each(["edição e retorno", "falha", "troca de persona"])(
  "descarta entrega tardia após %s",
  async (mode) => {
    const { scope, state, props, results, finish, emit } = setup();
    try {
      state.question.value = "Margem";
      const pending = state.search();
      if (mode === "edição e retorno") {
        state.question.value = "Margem bruta";
        state.question.value = "Margem";
      } else if (mode === "falha") {
        props.failEpoch++;
      } else {
        scope.stop();
      }
      emit.mockClear();
      finish({ matches: results, complete: true });
      await pending;
      expect(state.matches.value).toEqual([]);
      expect(state.loading.value).toBe(false);
      expect(emit).not.toHaveBeenCalled();
    } finally {
      scope.stop();
    }
  },
);
