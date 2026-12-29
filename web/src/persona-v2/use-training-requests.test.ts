import { effectScope, reactive } from "vue";
import { afterEach, expect, it, vi } from "vitest";
import { useTrainingRequests } from "./use-training-requests";

const endpoint = "/api/admin/personas/alpha/erros-interacao?kind=training_request";
const content = { intent: "Comparar margens", missing: "Regra", acceptance: "Um caso sintético" };

function setup() {
  vi.useFakeTimers();
  const scope = effectScope();
  const row = {
    id: "request",
    personaId: "alpha",
    trainingGap: "regra",
    trainingRequest: content,
    createdAt: new Date(Date.now() - 86400000 + 1000).toISOString(),
    question: "Texto sem uso na interface",
    execution: { summary: "Relato sem uso" },
  };
  const reply = vi
    .fn<() => Promise<unknown>>()
    .mockResolvedValue({ items: [row], nextCursor: "next" });
  const calls: string[] = [];
  const props = reactive({
    personaBase: "/api/admin/personas/alpha",
    async api<T>(url: string) {
      calls.push(url);
      return (await reply()) as T;
    },
  });
  const state = scope.run(() => useTrainingRequests(props, (action) => action()))!;
  return { scope, props, state, reply, calls, row };
}
afterEach(() => vi.useRealTimers());

it("mantém somente metadados na página, revalida o comprovante e oculta a síntese ao vencer", async () => {
  const { scope, state, calls, row } = setup();
  try {
    await state.loadRequests();
    expect(state.requests.value).toEqual([
      { id: "request", gap: "Regra", createdAt: row.createdAt, expired: false },
    ]);
    expect(state.synthesis.value).toBeUndefined();
    await state.openRequest("request");
    expect(state.synthesis.value).toEqual(content);
    vi.advanceTimersByTime(1000);
    expect(state.synthesis.value).toBeUndefined();
    expect(state.requests.value?.[0]?.expired).toBe(true);
    await state.loadRequests(true);
    expect(calls).toEqual([endpoint, endpoint + "&reportId=request", endpoint + "&beforeId=next"]);
  } finally {
    scope.stop();
  }
});

it.each([{ textExpired: true }, { createdAt: "inválido" }])(
  "não mostra texto expirado mesmo se a resposta o incluir (%o)",
  async (patch) => {
    const { scope, state, row, reply } = setup();
    try {
      await state.loadRequests();
      reply.mockResolvedValue({ items: [{ ...row, ...patch }] });
      await state.openRequest("request");
      expect(state.synthesis.value).toBeUndefined();
      expect(state.requests.value?.[0]?.expired).toBe(true);
    } finally {
      scope.stop();
    }
  },
);

it.each([{ personaId: "other" }, { trainingGap: undefined }, { id: "another" }])(
  "recusa origem, categoria ou comprovante divergente (%o)",
  async (patch) => {
    const { scope, state, reply, row } = setup();
    try {
      await state.loadRequests();
      reply.mockResolvedValue({ items: [{ ...row, ...patch }] });
      await expect(state.openRequest("request")).rejects.toThrow();
      expect(state.requests.value).toBeUndefined();
      expect(state.synthesis.value).toBeUndefined();
    } finally {
      scope.stop();
    }
  },
);

it("descarta a síntese após cancelamento, recusa ou troca de persona durante o carregamento", async () => {
  const { scope, state, reply, props } = setup();
  try {
    await state.loadRequests();
    await state.openRequest("request");
    state.closeRequest();
    expect(state.synthesis.value).toBeUndefined();
    reply.mockRejectedValueOnce(new Error("Acesso negado"));
    await expect(state.openRequest("request")).rejects.toThrow("Acesso negado");
    expect(state.requests.value).toBeUndefined();
    await state.loadRequests();
    const loading = state.openRequest("request");
    props.personaBase = "/api/admin/personas/beta";
    await loading;
    expect(state.synthesis.value).toBeUndefined();
    expect(state.selectedId.value).toBe("");
    expect(state.requests.value).toBeUndefined();
  } finally {
    scope.stop();
  }
});
