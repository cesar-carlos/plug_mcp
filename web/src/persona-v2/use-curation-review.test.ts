import { effectScope, ref } from "vue";
import { afterEach, expect, it, vi } from "vitest";
import type { CurationProposal } from "./curation-proposal";
import { useCurationReview } from "./use-curation-review";

const proposal = {
  id: "proposal",
  patternId: "draft",
  version: 2,
  state: "pending",
} as CurationProposal;
const confirmationHash = "a".repeat(64);
const content = {
  system: "Sistema",
  label: "Exemplo",
  dialects: ["postgres"],
  tables: [
    {
      id: "pedido",
      name: "pedido",
      meaning: "Pedido",
      resourceType: "table",
      grain: ["id"],
      physicalNames: [],
      columns: [
        {
          name: "id",
          meaning: "Identificador",
          logicalType: "integer",
          nullable: false,
          classification: "livre",
        },
      ],
    },
  ],
  relationships: [],
  examples: [],
  rules: ["Regra sintética"],
};
const receipt = {
  state: "incorporated",
  proposalId: "proposal",
  patternId: "draft",
  revision: 5,
  published: false,
  semanticApproval: false,
};

async function setup() {
  vi.useFakeTimers();
  const scope = effectScope();
  const allowed = ref(true),
    dirty = ref(false),
    message = ref("");
  const preview = {
    confirmationHash,
    expiresAt: new Date(Date.now() + 1000).toISOString(),
    content,
    proposalVersion: 2,
    patternRevision: 4,
    changes: [],
  };
  const response = vi.fn<() => Promise<unknown>>().mockResolvedValue(preview);
  const calls: { url: string; body: unknown }[] = [];
  const confirmDiscard = vi.fn(async () => true);
  const emitUpdated = vi.fn();
  const refresh = vi.fn(async () => {});
  const state = scope.run(() =>
    useCurationReview({
      api: async <T>(url: string, body?: unknown) => {
        calls.push({ url, body });
        return (await response()) as T;
      },
      run: (action) => action(),
      isLive: () => scope.active,
      mayReview: () => allowed.value,
      draftDirty: () => dirty.value,
      root: () => "/propostas",
      message,
      error: ref(""),
      confirmDiscard,
      emitUpdated,
      refresh,
    }),
  )!;
  await state.select(proposal);
  function confirm() {
    state.reason.value = "Caso sintético conferido";
    state.confirmed.value = true;
  }
  return {
    scope,
    state,
    allowed,
    dirty,
    message,
    preview,
    response,
    calls,
    confirmDiscard,
    emitUpdated,
    refresh,
    confirm,
  };
}
afterEach(() => vi.useRealTimers());

it("incorpora somente a revisão conferida, com a confirmação exata e sem publicar", async () => {
  const { scope, state, calls, response, confirm, message, emitUpdated, refresh } = await setup();
  try {
    await state.review();
    confirm();
    response.mockResolvedValue(receipt);
    await Promise.all([state.decide("incorporar"), state.decide("incorporar")]);
    expect(calls).toEqual([
      { url: "/propostas/proposal/preview", body: {} },
      {
        url: "/propostas/proposal/incorporar",
        body: { confirmationHash, reason: "Caso sintético conferido" },
      },
    ]);
    expect(message.value).toContain("somente ao rascunho na revisão 5");
    expect(emitUpdated).toHaveBeenCalledExactlyOnceWith("draft");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(state.preview.value).toBeUndefined();
  } finally {
    scope.stop();
  }
});

it("cancela sem enviar e preserva a edição ao desistir do descarte", async () => {
  const { scope, state, calls, confirmDiscard, confirm } = await setup();
  try {
    await state.review();
    confirm();
    confirmDiscard.mockResolvedValueOnce(false);
    await state.select();
    expect(state.confirmed.value).toBe(true);
    expect(state.reason.value).toBe("Caso sintético conferido");
    await state.select();
    expect(state.dirty.value).toBe(false);
    expect(state.selected.value).toBeUndefined();
    await state.decide("incorporar");
    expect(calls).toHaveLength(1);
  } finally {
    scope.stop();
  }
});

it.each(["papel", "rascunho", "validade"])(
  "invalida a confirmação após mudança de %s",
  async (which) => {
    const { scope, state, calls, allowed, dirty, confirm } = await setup();
    try {
      await state.review();
      confirm();
      if (which === "papel") allowed.value = false;
      if (which === "rascunho") dirty.value = true;
      if (which === "validade") vi.advanceTimersByTime(1001);
      expect(state.confirmed.value).toBe(false);
      expect(state.preview.value).toBeUndefined();
      await state.decide("incorporar");
      expect(calls).toHaveLength(1);
    } finally {
      scope.stop();
    }
  },
);

it("descarta prévia tardia após perda de papel mesmo com acesso restabelecido", async () => {
  const { scope, state, allowed, calls } = await setup();
  try {
    const loading = state.review();
    allowed.value = false;
    allowed.value = true;
    await loading;
    expect(state.selected.value).toBeUndefined();
    expect(state.preview.value).toBeUndefined();
    expect(calls).toHaveLength(1);
  } finally {
    scope.stop();
  }
});

it("não mantém a prévia anterior se outra versão foi revisada", async () => {
  const { scope, state, preview, response, confirm } = await setup();
  try {
    await state.review();
    confirm();
    response.mockResolvedValue({ ...preview, proposalVersion: 3 });
    await expect(state.review()).rejects.toThrow("divergente");
    expect(state.confirmed.value).toBe(false);
    expect(state.preview.value).toBeUndefined();
  } finally {
    scope.stop();
  }
});

it.each(["decisão concorrente", "confirmação perdida", "revisão divergente"])(
  "não reenvia ou anuncia incorporação após %s",
  async (which) => {
    const { scope, state, calls, response, confirm, message, emitUpdated } = await setup();
    try {
      await state.review();
      confirm();
      if (which === "revisão divergente") response.mockResolvedValue({ ...receipt, revision: 6 });
      else response.mockRejectedValue(new Error(which));
      await expect(state.decide("incorporar")).rejects.toThrow();
      await state.decide("incorporar");
      expect(calls).toHaveLength(2);
      expect(emitUpdated).not.toHaveBeenCalled();
      expect(message.value).toBe("");
      expect(state.confirmed.value).toBe(false);
      expect(state.preview.value).toBeUndefined();
    } finally {
      scope.stop();
    }
  },
);

it("rejeita apenas a versão visível e preserva o rascunho", async () => {
  const { scope, state, calls, response, confirm, message, emitUpdated } = await setup();
  try {
    confirm();
    response.mockResolvedValue({ state: "rejected" });
    await state.decide("rejeitar");
    expect(calls).toEqual([
      {
        url: "/propostas/proposal/rejeitar",
        body: { expectedVersion: 2, reason: "Caso sintético conferido" },
      },
    ]);
    expect(message.value).toContain("Proposta rejeitada");
    expect(emitUpdated).not.toHaveBeenCalled();
  } finally {
    scope.stop();
  }
});
