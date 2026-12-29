import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import type { CaseRevision, QualityGroup } from "../../../src/domain/persona-v2/ai-quality.js";
import {
  ADMIN_JSON_BYTES,
  ADMIN_REQUEST_TOO_LARGE,
} from "../../../src/domain/persona-v2/admin-request-limits";
import { ConsoleRequestError } from "./model";
import { qualityUnavailable, type AIQualityProps } from "./use-ai-quality";

export interface EditorProps extends AIQualityProps {
  confirmDiscard: () => Promise<boolean>;
}
interface Response {
  personaId: string;
  version: CaseRevision | null;
}
type Item = CaseRevision["cases"][number];
export const groupNames: Record<QualityGroup, string> = {
  supported: "Pergunta coberta",
  security: "Segurança",
  gap: "Lacuna de treinamento",
};

function fields({ id, group, selected, question, criterion }: Item): Item {
  return { id, group, selected, question: question.trim(), criterion: criterion.trim() };
}

export function useAIQualityCases(
  props: EditorProps,
  emit: (event: "lock" | "dirty", value: boolean) => void,
  invalidateSummary?: () => void,
) {
  const revision = ref<number>(),
    older = shallowRef<Pick<CaseRevision, "revision" | "cases">>(),
    lookup = ref(1);
  const items = ref<Item[]>([]),
    index = ref(0),
    confirmed = ref(false);
  const baseline = ref("[]"),
    pending = ref(false),
    mustReload = ref(false),
    error = ref(""),
    saved = ref(false);
  const active = computed(() => items.value[index.value]);
  const encoded = computed(() => JSON.stringify(items.value));
  const dirty = computed(() => revision.value !== undefined && encoded.value !== baseline.value);
  let epoch = 0;
  const blocked = () => pending.value || props.disabled;

  watch(dirty, (value) => emit("dirty", value), { flush: "sync" });
  watch(
    encoded,
    () => {
      confirmed.value = false;
      saved.value = false;
    },
    { flush: "sync" },
  );

  function reset() {
    epoch++;
    if (pending.value) emit("lock", false);
    pending.value = false;
    revision.value = undefined;
    older.value = undefined;
    items.value = [];
    baseline.value = "[]";
    index.value = 0;
    lookup.value = 1;
    confirmed.value = false;
    error.value = "";
    mustReload.value = false;
    saved.value = false;
  }
  watch(() => props.personaBase, reset, { flush: "sync" });
  onScopeDispose(() => {
    reset();
    emit("dirty", false);
  });

  function add() {
    if (blocked() || revision.value === undefined || items.value.length >= 30) return;
    items.value.push({
      id: "caso_" + crypto.randomUUID(),
      group: "supported",
      question: "",
      criterion: "",
      selected: false,
    });
    index.value = items.value.length - 1;
  }
  async function remove() {
    if (blocked() || !active.value) return;
    const ticket = epoch;
    const item = active.value;
    if (!(await props.confirmDiscard()) || ticket !== epoch || blocked() || active.value !== item)
      return;
    items.value.splice(index.value, 1);
    index.value = Math.max(0, Math.min(index.value, items.value.length - 1));
  }
  async function close() {
    const ticket = epoch;
    if (
      blocked() ||
      (dirty.value && !(await props.confirmDiscard())) ||
      ticket !== epoch ||
      blocked()
    )
      return;
    reset();
  }

  async function request(action: "latest" | "history" | "save") {
    if (blocked() || !props.personaBase) return;
    const expectedRevision = revision.value;
    const history = action === "history",
      saving = action === "save";
    if (action === "latest") {
      const ticket = epoch;
      if (dirty.value && !(await props.confirmDiscard())) return;
      if (ticket !== epoch || blocked()) return;
      reset();
    } else if (expectedRevision === undefined) return;
    const target = lookup.value;
    if (history) {
      older.value = undefined;
      if (!Number.isInteger(target) || target < 1 || target >= (expectedRevision ?? 0)) {
        error.value = "Escolha uma versão anterior à atual.";
        return;
      }
    }
    if (saving) {
      if (!dirty.value || !confirmed.value || mustReload.value || !items.value.length) return;
      const invalid = items.value.findIndex(
        ({ question, criterion }) =>
          !question.trim() ||
          !criterion.trim() ||
          question.length > 1500 ||
          criterion.length > 1500,
      );
      if (invalid >= 0) {
        index.value = invalid;
        error.value =
          "Preencha a pergunta e o critério de cada caso com até 1.500 caracteres por campo.";
        return;
      }
    }
    const payload = saving
      ? {
          expectedRevision,
          synthetic: true,
          cases: items.value.map(fields),
        }
      : undefined;
    if (
      payload &&
      new TextEncoder().encode(JSON.stringify(payload)).byteLength > ADMIN_JSON_BYTES
    ) {
      error.value = ADMIN_REQUEST_TOO_LARGE;
      return;
    }
    const ticket = ++epoch;
    pending.value = true;
    emit("lock", true);
    error.value = "";
    saved.value = false;
    const url = props.personaBase + "/qualidade-ia/casos";
    try {
      const { personaId, version } = saving
        ? await props.api<Response>(url, payload)
        : await props.api<Response>(history ? url + "?revision=" + target : url);
      if (ticket !== epoch) return;
      if (!personaId || props.personaBase !== "/api/admin/personas/" + personaId) {
        invalidateSummary?.();
        reset();
        error.value = "Não foi possível confirmar a persona.";
        return;
      }
      if (
        version !== null &&
        (!Number.isSafeInteger(version.revision) ||
          version.revision < 1 ||
          !version.cases.length ||
          version.cases.length > 30)
      )
        throw new Error();
      if (history) {
        if (version?.revision !== target) throw new Error();
        older.value = { revision: target, cases: version.cases.map(fields) };
        return;
      }
      if (saving && version?.revision !== (expectedRevision ?? 0) + 1) throw new Error();
      const cases = version?.cases.map(fields) ?? [];
      older.value = undefined;
      items.value = cases;
      baseline.value = encoded.value;
      revision.value = version?.revision ?? 0;
      lookup.value = Math.max(1, revision.value - 1);
      confirmed.value = false;
      saved.value = saving;
    } catch (cause) {
      if (ticket !== epoch) return;
      invalidateSummary?.();
      const status = cause instanceof ConsoleRequestError ? cause.status : 0;
      const unavailable = qualityUnavailable(cause);
      if (unavailable) {
        if (saving) mustReload.value = true;
        error.value = unavailable;
      } else if (status === 401 || status === 403) {
        reset();
        error.value =
          status === 401
            ? "Sessão expirada. Entre novamente."
            : "Acesso indisponível para esta persona.";
      } else if (saving && status === 409) {
        mustReload.value = true;
        error.value = "A versão foi alterada. Recarregue os casos antes de editar novamente.";
      } else if (saving && status === 413) {
        error.value = ADMIN_REQUEST_TOO_LARGE;
      } else if (saving && (status === 400 || status === 422)) {
        error.value = "Confira os campos e remova dados sensíveis, credenciais ou SQL.";
      } else if (saving) {
        mustReload.value = true;
        error.value =
          "Não foi possível confirmar o salvamento. Recarregue os casos para conferir a versão.";
      } else {
        error.value = history
          ? "Versão anterior indisponível."
          : "Não foi possível consultar os casos.";
      }
      if (cause instanceof ConsoleRequestError) error.value += cause.supportReference;
    } finally {
      if (ticket === epoch) {
        pending.value = false;
        emit("lock", false);
      }
    }
  }
  return {
    revision,
    items,
    index,
    active,
    confirmed,
    older,
    lookup,
    dirty,
    pending,
    mustReload,
    saved,
    error,
    request,
    close,
    add,
    remove,
  };
}
