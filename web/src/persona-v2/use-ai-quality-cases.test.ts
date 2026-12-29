import { effectScope, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import type { CaseRevision } from "../../../src/domain/persona-v2/ai-quality.js";
import { ConsoleRequestError } from "./model";
import { useAIQualityCases, type EditorProps } from "./use-ai-quality-cases";

const personaBase = "/api/admin/personas/demo";
const url = personaBase + "/qualidade-ia/casos";
const item: CaseRevision["cases"][number] = {
  id: "teste",
  group: "supported",
  question: "Quantos pedidos fictícios?",
  criterion: "Contar pedidos.",
  selected: false,
};
function response(revision: number, cases = [item]) {
  return {
    personaId: "demo",
    version: revision ? { revision, recordedAt: "2026-02-01T12:00:00Z", cases } : null,
  };
}
function setup() {
  const scope = effectScope();
  const api = vi.fn<EditorProps["api"]>();
  const confirmDiscard = vi.fn<EditorProps["confirmDiscard"]>().mockResolvedValue(false);
  const props = reactive<EditorProps>({
    personaBase,
    disabled: false,
    api: api as EditorProps["api"],
    confirmDiscard,
  });
  const emit = vi.fn((event: "dirty" | "lock", value: boolean) => {
    if (event === "lock") props.disabled = value;
  });
  return {
    scope,
    api,
    props,
    confirmDiscard,
    emit,
    ...scope.run(() => useAIQualityCases(props, emit))!,
  };
}

describe("editor de casos sintéticos da IA", () => {
  it("preserva a edição acima de 64 KiB em UTF-8 sem tentar gravar e permite reduzir o conteúdo", async () => {
    const e = setup();
    const cases = Array.from({ length: 24 }, (_, i) => ({
      ...item,
      id: "teste_" + i,
      criterion: "é".repeat(1400),
    }));
    e.api.mockResolvedValueOnce(response(0));
    await e.request("latest");
    e.items.value = cases;
    e.confirmed.value = true;
    await e.request("save");
    expect(e.api).toHaveBeenCalledTimes(1);
    expect(e.error.value).toContain("64 KiB");
    expect(e.items.value).toEqual(cases);
    expect(e.mustReload.value).toBe(false);
    e.items.value = [item];
    e.confirmed.value = true;
    e.api.mockRejectedValueOnce(new ConsoleRequestError("private", "REQUEST_TOO_LARGE", 413));
    await e.request("save");
    expect(e.api).toHaveBeenCalledTimes(2);
    expect(e.error.value).toContain("64 KiB");
    expect(e.mustReload.value).toBe(false);
    e.scope.stop();
  });
  it("exige abertura explícita, nova confirmação após alteração e envio único com revisão", async () => {
    const e = setup();
    e.api.mockResolvedValueOnce(response(0));
    expect(e.api).not.toHaveBeenCalled();
    await e.request("latest");
    expect(e.revision.value).toBe(0);
    e.add();
    expect(e.dirty.value).toBe(true);
    const id = e.active.value.id;
    expect(id).toMatch(/^caso_[a-z0-9-]+$/);
    e.confirmed.value = true;
    await e.request("save");
    expect(e.error.value).toContain("Preencha");
    Object.assign(e.active.value, { ...item, id, question: " " + item.question + " " });
    e.confirmed.value = true;
    e.active.value.selected = true;
    expect(e.confirmed.value).toBe(false);
    await e.request("save");
    expect(e.api.mock.calls).toEqual([[url]]);
    const cases = [{ ...item, id, selected: true }];
    e.api.mockResolvedValueOnce(response(1, cases));
    e.confirmed.value = true;
    await Promise.all([e.request("save"), e.request("save")]);
    expect(e.api.mock.calls[1]).toEqual([url, { expectedRevision: 0, synthetic: true, cases }]);
    expect(e.api).toHaveBeenCalledTimes(2);
    expect(e.dirty.value).toBe(false);
    expect(e.saved.value).toBe(true);
    expect(e.revision.value).toBe(1);
    expect(e.emit).toHaveBeenCalledWith("dirty", true);
    expect(e.emit).toHaveBeenCalledWith("dirty", false);
    expect(e.props.disabled).toBe(false);
  });

  it("mantém edições separadas da versão anterior e não reenvia conteúdo extra", async () => {
    const e = setup();
    const past = { ...item, question: "Pergunta antiga" };
    e.api.mockResolvedValueOnce(response(2)).mockResolvedValueOnce(response(1, [past]));
    await e.request("latest");
    expect(e.emit.mock.calls.some(([event]) => event === "dirty")).toBe(false);
    Object.assign(e.active.value, { group: "gap", extra: "private" });
    await e.request("history");
    expect(e.api.mock.calls[1]).toEqual([url + "?revision=1"]);
    expect(e.older.value?.cases).toEqual([past]);
    expect(e.revision.value).toBe(2);
    expect(e.active.value.question).toBe(item.question);
    const cases = [{ ...item, group: "gap" as const }];
    e.api.mockResolvedValueOnce(response(3, cases));
    e.confirmed.value = true;
    await e.request("save");
    expect(e.api.mock.calls[2]).toEqual([url, { expectedRevision: 2, synthetic: true, cases }]);
    expect(e.older.value).toBeUndefined();
  });

  it("recusa histórico inexistente ou divergente e preserva o rascunho local", async () => {
    const e = setup();
    e.api
      .mockResolvedValueOnce(response(3))
      .mockRejectedValueOnce(new ConsoleRequestError("private", "missing", 409))
      .mockResolvedValueOnce(response(1));
    await e.request("latest");
    e.active.value.criterion = "Novo critério";
    e.lookup.value = 3;
    await e.request("history");
    expect(e.api).toHaveBeenCalledTimes(1);
    e.lookup.value = 2;
    for (let i = 0; i < 2; i++) {
      await e.request("history");
      expect(e.error.value).toMatch(/indisponível/);
      expect(e.older.value).toBeUndefined();
      expect(e.active.value.criterion).toBe("Novo critério");
    }
  });

  it("pede confirmação antes de remover um caso, recarregar ou fechar com edições", async () => {
    const e = setup();
    e.api.mockResolvedValueOnce(response(1));
    await e.request("latest");
    e.add();
    await e.remove();
    await e.close();
    await e.request("latest");
    expect(e.confirmDiscard).toHaveBeenCalledTimes(3);
    expect(e.api).toHaveBeenCalledTimes(1);
    expect(e.items.value.length).toBe(2);
    e.confirmDiscard.mockResolvedValue(true);
    await e.remove();
    expect(e.items.value).toEqual([item]);
    expect(e.dirty.value).toBe(false);
    e.active.value.question = "Teste";
    await e.close();
    expect(e.items.value).toEqual([]);
    expect(e.revision.value).toBeUndefined();
  });

  it.each([401, 403])("apaga inclusive o histórico após revogação %s", async (status) => {
    const e = setup();
    e.api
      .mockResolvedValueOnce(response(2))
      .mockResolvedValueOnce(response(1))
      .mockRejectedValueOnce(new ConsoleRequestError("private", "denied", status));
    await e.request("latest");
    await e.request("history");
    e.active.value.selected = true;
    e.confirmed.value = true;
    await e.request("save");
    expect(e.error.value).toMatch(status === 401 ? /expirada/ : /Acesso/);
    expect(e.error.value).not.toContain("private");
    expect(e.items.value).toEqual([]);
    expect(e.older.value).toBeUndefined();
    expect(e.dirty.value).toBe(false);
    expect(e.props.disabled).toBe(false);
  });

  it.each([409, 500])("não repete gravação após conflito ou estado incerto %s", async (status) => {
    const e = setup();
    e.api
      .mockResolvedValueOnce(response(1))
      .mockRejectedValueOnce(new ConsoleRequestError("private", "failed", status));
    await e.request("latest");
    e.active.value.selected = true;
    e.confirmed.value = true;
    await e.request("save");
    await e.request("save");
    expect(e.error.value).toMatch(/Recarregue/);
    expect(e.api).toHaveBeenCalledTimes(2);
    expect(e.dirty.value).toBe(true);
    expect(e.mustReload.value).toBe(true);
  });

  it.each(["dispose", "context", "wrong persona"])(
    "descarta respostas atrasadas ou indevidas (%s)",
    async (mode) => {
      const e = setup();
      e.api.mockResolvedValueOnce({
        ...response(1),
        personaId: mode === "wrong persona" ? "other" : "demo",
      });
      const pending = e.request("latest");
      if (mode === "dispose") e.scope.stop();
      if (mode === "context") {
        e.props.personaBase += "-other";
        e.props.personaBase = personaBase;
      }
      await pending;
      expect(e.revision.value).toBeUndefined();
      expect(e.items.value).toEqual([]);
      expect(e.props.disabled).toBe(false);
    },
  );
});
