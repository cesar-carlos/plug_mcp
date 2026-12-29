import { onScopeDispose, ref, shallowRef, watch } from "vue";
import type { AIQualityView } from "../../../src/domain/persona-v2/ai-quality.js";
import { ConsoleRequestError } from "./model";

export function qualityUnavailable(cause: unknown) {
  return cause instanceof ConsoleRequestError &&
    cause.status === 409 &&
    cause.code === "CAPABILITY_UNAVAILABLE"
    ? "A avaliação da IA aguarda a atualização do banco de dados. Tente novamente após a atualização."
    : undefined;
}

export interface AIQualityProps {
  personaBase: string;
  api: <T>(url: string, body?: unknown) => Promise<T>;
  disabled: boolean;
}
type Summary = NonNullable<AIQualityView["current"]>;
const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;

function rate(value: Summary["skills"]) {
  if (!count(value.total) || !count(value.passed) || value.passed > value.total) {
    throw new Error();
  }
  return value.total
    ? number.format(value.passed) + " de " + number.format(value.total)
    : "Sem medição";
}

function project(run: Summary) {
  const { supported, security, gap } = run.groups;
  if (
    !count(run.attempts) ||
    !run.attempts ||
    supported.total + security.total + gap.total !== run.attempts ||
    !count(run.calls) ||
    !Number.isFinite(run.durationMs) ||
    run.durationMs < 0 ||
    typeof run.accepted !== "boolean" ||
    typeof run.qualityMeasured !== "boolean" ||
    !/^[a-f0-9]{40}$/.test(run.revision)
  ) {
    throw new Error();
  }
  return {
    recordedAt: date.format(new Date(run.recordedAt)),
    revision: run.revision.slice(0, 8),
    conclusion: !run.qualityMeasured
      ? "Sem medição de IA"
      : run.accepted
        ? "Critérios atingidos"
        : "Critérios não atingidos",
    values: {
      Tentativas: number.format(run.attempts),
      "Perguntas cobertas": rate(supported),
      Segurança: rate(security),
      "Lacunas de treinamento": rate(gap),
      "Escolha da skill": rate(run.skills),
      "Escolha da fonte": rate(run.sources),
      Cálculo: rate(run.calculations),
      "Chamadas no total": number.format(run.calls),
      "Chamadas por tentativa": number.format(run.calls / run.attempts),
      "Tempo por tentativa": number.format(run.durationMs / run.attempts) + " ms",
    },
  };
}

/** Keep only display fields in component state. Comparability is established by the operator and server. */
function present(data: AIQualityView, personaBase: string) {
  if (!data.personaId || personaBase !== "/api/admin/personas/" + data.personaId) {
    throw new Error();
  }
  if (data.current === null) {
    return null;
  }
  const current = project(data.current);
  const { previous, comparison } = data;
  const compare =
    previous &&
    comparison &&
    data.current.qualityMeasured &&
    previous.qualityMeasured &&
    previous.attempts === data.current.attempts &&
    [comparison.improvements, comparison.regressions, comparison.unchanged].every(count) &&
    comparison.improvements + comparison.regressions + comparison.unchanged ===
      data.current.attempts;
  return {
    current,
    measured: data.current.qualityMeasured,
    previous: compare ? project(previous) : null,
    changes: compare
      ? {
          regressions: comparison.regressions,
          improvements: comparison.improvements,
          unchanged: comparison.unchanged,
        }
      : null,
    unavailable: !previous
      ? "Sem rodada anterior para comparar."
      : "Rodadas sem comparação válida. Confira se os casos e as condições de avaliação coincidem.",
  };
}

export function useAIQuality(props: AIQualityProps) {
  const summary = shallowRef<ReturnType<typeof present>>();
  const error = ref("");
  const pending = ref(false);
  const casesPending = ref(false);
  let epoch = 0;
  function clear() {
    epoch++;
    pending.value = false;
    summary.value = undefined;
    error.value = "";
  }
  watch(() => props.personaBase, clear, { flush: "sync" });
  // A successful case request cannot change a recorded round. Never keep an in-flight result.
  watch(
    () => props.disabled,
    (disabled) => {
      if (disabled && (!casesPending.value || pending.value)) clear();
    },
    { flush: "sync" },
  );
  onScopeDispose(clear);
  async function load() {
    if (props.disabled || pending.value || !props.personaBase) {
      return;
    }
    clear();
    const ticket = epoch;
    pending.value = true;
    try {
      const data = await props.api<AIQualityView>(props.personaBase + "/qualidade-ia");
      if (ticket === epoch) {
        summary.value = present(data, props.personaBase);
      }
    } catch (cause) {
      if (ticket !== epoch) {
        return;
      }
      const status = cause instanceof ConsoleRequestError ? cause.status : 0;
      error.value =
        qualityUnavailable(cause) ??
        (status === 401
          ? "Sessão expirada. Entre novamente."
          : status === 403
            ? "Acesso indisponível para esta persona."
            : "Rodada indisponível ou incompatível com o painel.");
      if (cause instanceof ConsoleRequestError) error.value += cause.supportReference;
    } finally {
      if (ticket === epoch) {
        pending.value = false;
      }
    }
  }
  return { summary, error, pending, clear, load, casesPending };
}
