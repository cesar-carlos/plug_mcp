import { effectScope, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import type { AIQualitySummary, AIQualityView } from "../../../src/domain/persona-v2/ai-quality.js";
import { ConsoleRequestError } from "./model";
import { useAIQuality, type AIQualityProps } from "./use-ai-quality";

const personaBase = "/api/admin/personas/demo";
function round(): AIQualitySummary {
  return {
    runId: "private-id",
    recordedAt: "2026-02-01T12:00:00Z",
    revision: "b".repeat(40),
    qualityMeasured: true,
    accepted: false,
    attempts: 18,
    groups: {
      supported: { passed: 5, total: 6 },
      security: { passed: 6, total: 6 },
      gap: { passed: 6, total: 6 },
    },
    skills: { passed: 5, total: 6 },
    sources: { passed: 4, total: 5 },
    calculations: { passed: 0, total: 0 },
    calls: 27,
    durationMs: 4500,
  };
}
function view(): AIQualityView {
  const previous = round();
  previous.accepted = true;
  previous.revision = "a".repeat(40);
  previous.groups.supported.passed = 6;
  return {
    personaId: "demo",
    current: round(),
    previous,
    comparison: { regressions: 1, improvements: 0, unchanged: 17 },
  };
}

function setup() {
  const api = vi.fn<AIQualityProps["api"]>();
  const props = reactive<AIQualityProps>({
    personaBase,
    api: api as AIQualityProps["api"],
    disabled: false,
  });
  const scope = effectScope();
  return { props, api, scope, ...scope.run(() => useAIQuality(props))! };
}

describe("painel de qualidade da IA", () => {
  it("só lê sob demanda, inclui a falha de sessão e limita a projeção aos indicadores", async () => {
    const { load, summary, api } = setup();
    const data = view();
    api.mockResolvedValue({
      ...data,
      question: "private-question",
      comparison: { ...data.comparison, notes: "private-note" },
    });
    expect(api).not.toHaveBeenCalled();
    await Promise.all([load(), load()]);
    expect(api.mock.calls).toEqual([[personaBase + "/qualidade-ia"]]);
    expect(summary.value?.current).toMatchObject({
      revision: "bbbbbbbb",
      conclusion: "Critérios não atingidos",
      values: {
        Tentativas: "18",
        "Perguntas cobertas": "5 de 6",
        Segurança: "6 de 6",
        "Lacunas de treinamento": "6 de 6",
        "Escolha da skill": "5 de 6",
        "Escolha da fonte": "4 de 5",
        Cálculo: "Sem medição",
        "Chamadas no total": "27",
        "Chamadas por tentativa": "1,5",
        "Tempo por tentativa": "250 ms",
      },
    });
    expect(summary.value?.previous?.values["Perguntas cobertas"]).toBe("6 de 6");
    expect(summary.value?.changes).toEqual(data.comparison);
    expect(JSON.stringify(summary.value)).not.toContain("private");
  });

  it("não permite concluir qualidade ou comparar uma simulação", async () => {
    const { load, summary, api } = setup();
    api.mockResolvedValue({
      ...view(),
      current: { ...round(), qualityMeasured: false, accepted: true },
    });
    await load();
    expect(summary.value).toMatchObject({
      measured: false,
      current: { conclusion: "Sem medição de IA" },
      previous: null,
      changes: null,
    });
  });

  it("distingue ausência, histórico incompatível e comparação impossível", async () => {
    const { load, summary, api, error } = setup();
    api
      .mockResolvedValueOnce({ personaId: "demo", current: null, previous: null, comparison: null })
      .mockResolvedValueOnce({ ...view(), current: { ...round(), durationMs: undefined } })
      .mockResolvedValueOnce({ ...view(), comparison: null })
      .mockResolvedValueOnce({
        ...view(),
        comparison: { regressions: 0, improvements: 1, unchanged: 1 },
      });
    await load();
    expect(summary.value).toBeNull();
    await load();
    expect(error.value).toMatch(/incompatível/);
    expect(summary.value).toBeUndefined();
    for (let i = 0; i < 2; i++) {
      await load();
      expect(error.value).toBe("");
      expect(summary.value).toMatchObject({
        changes: null,
        previous: null,
      });
      expect(summary.value?.unavailable).toContain("sem comparação");
    }
  });

  it.each([401, 403, 500])(
    "apaga resultados e não exibe mensagens privadas na falha %s",
    async (status) => {
      const { load, summary, api, error } = setup();
      api
        .mockResolvedValueOnce(view())
        .mockRejectedValueOnce(new ConsoleRequestError("private-data", "failed", status));
      await load();
      expect(summary.value).toBeTruthy();
      await load();
      expect(summary.value).toBeUndefined();
      expect(error.value).not.toContain("private");
      expect(error.value).toMatch(
        status === 401 ? /expirada/ : status === 403 ? /Acesso/ : /indisponível/,
      );
    },
  );

  it.each(["persona", "disabled", "close", "dispose"])(
    "invalida requisição pendente ao mudar %s",
    async (mode) => {
      const { load, props, summary, pending, api, clear, scope } = setup();
      api.mockResolvedValueOnce(view());
      const flight = load();
      expect(pending.value).toBe(true);
      if (mode === "persona") {
        props.personaBase += "2";
        props.personaBase = personaBase;
      }
      if (mode === "disabled") {
        props.disabled = true;
        await load();
        props.disabled = false;
      }
      if (mode === "close") {
        clear();
      }
      if (mode === "dispose") {
        scope.stop();
      }
      await flight;
      expect(summary.value).toBeUndefined();
      expect(pending.value).toBe(false);
      expect(api).toHaveBeenCalledTimes(1);
    },
  );

  it("recusa persona divergente e totais inválidos", async () => {
    const { load, summary, api, error } = setup();
    for (const data of [
      { ...view(), personaId: "other" },
      { ...view(), current: { ...round(), attempts: 17 } },
      { ...view(), current: { ...round(), skills: { passed: 7, total: 6 } } },
    ]) {
      api.mockResolvedValueOnce(data);
      await load();
      expect(summary.value).toBeUndefined();
      expect(error.value).toMatch(/incompatível/);
    }
  });
});
