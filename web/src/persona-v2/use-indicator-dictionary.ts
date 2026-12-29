import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from "vue";
import { ConsoleRequestError, type Training } from "./model";

type Metric = NonNullable<Training["semantics"]>["metrics"][number];
type Field = Metric["inputs"][number];
interface IndicatorPublication {
  skillId: string;
  id: string;
  hash: string;
  revision: number;
  sourceId: string;
  dialect: string;
  sourceName: string;
  name: string;
  metrics: Metric[];
}
export interface IndicatorDirectory {
  revision: number;
  sourceId: string;
  dialect: string;
  publications: IndicatorPublication[];
}
export interface IndicatorProps {
  root: string;
  revision: number;
  disabled: boolean;
  api: <T>(url: string, body?: unknown) => Promise<T>;
}

const label = (f: Field) => f.table + "." + f.column;
const normalized = (name: string) =>
  name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
export function indicatorDetails(metric: Metric) {
  return {
    Definição: metric.definition,
    Agregação: aggregationLabels[metric.aggregation],
    Unidade: metric.unit,
    Período: metric.timePolicy,
    Filtros: metric.filters.join(" · ") || "Sem filtros declarados",
    Nulos: metric.nullPolicy,
    "Valores negativos": metric.negativePolicy,
    Conciliação: metric.reconciliation,
    Campos: metric.inputs.map(label).join(", "),
    Grão: metric.grain.map(label).join(", "),
  };
}

export const aggregationLabels = {
  sum: "Soma",
  count: "Contagem",
  count_distinct: "Contagem de valores distintos",
  min: "Mínimo",
  max: "Máximo",
  average: "Média",
  ratio: "Razão",
  classification: "Classificação",
} satisfies Record<Metric["aggregation"], string>;

export function useIndicatorDictionary(props: IndicatorProps, training: Ref<Training>) {
  const publications = shallowRef<IndicatorPublication[]>();
  const pending = ref(false);
  const error = ref("");
  const copied = ref(false);
  const selected = ref("");
  const newId = ref("");
  const mapping = ref<Record<string, string>>({});
  const entries = computed(() =>
    (publications.value ?? []).flatMap((publication) =>
      publication.metrics.map((metric) => ({
        key: publication.id + "/" + metric.id,
        publication,
        metric,
      })),
    ),
  );
  const current = computed(() => entries.value.find((item) => item.key === selected.value));
  const differences = computed(() => {
    const entry = current.value;
    if (!entry) {
      return [];
    }
    const details = indicatorDetails(entry.metric);
    return entries.value.flatMap(({ publication, metric, key }) => {
      if (key === entry.key || normalized(metric.name) !== normalized(entry.metric.name)) {
        return [];
      }
      const alternative = indicatorDetails(metric);
      const changes = (Object.keys(details) as (keyof typeof details)[])
        .filter((key) => alternative[key] !== details[key])
        .map((key) => ({ label: key, value: alternative[key] }));
      return changes.length ? [{ key, publication, changes }] : [];
    });
  });
  const fields = computed(() => {
    const metric = current.value?.metric;
    return metric ? [...new Set([...metric.inputs, ...metric.grain].map(label))] : [];
  });
  const destinations = computed(() =>
    training.value.columns
      .filter(
        (column) =>
          column.classification !== "segredo" &&
          column.classification !== "inferido" &&
          (column.uses ? column.uses.length > 0 : column.classification === "livre"),
      )
      .map((column) => ({ table: column.table, column: column.name })),
  );
  const block = computed(() => {
    const publication = current.value?.publication;
    if (!publication) {
      return "";
    }
    if (
      publication.sourceId !== training.value.sourceId ||
      publication.dialect !== training.value.dialect
    ) {
      return "Somente consulta. A cópia exige a mesma base e o mesmo dialeto do rascunho.";
    }
    const metrics = training.value.semantics?.metrics ?? [];
    if (metrics.length >= 50) {
      return "O rascunho já tem 50 métricas.";
    }
    if (destinations.value.length < fields.value.length) {
      return "Faltam campos elegíveis no rascunho para este mapeamento.";
    }
    return "";
  });
  const invalid = computed(() => {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(newId.value)) {
      return "Use letras minúsculas, números e sublinhados. Comece com uma letra.";
    }
    if (training.value.semantics?.metrics.some((item) => item.id === newId.value)) {
      return "Esse identificador já existe no rascunho. Escolha outro.";
    }
    const targets = fields.value.map((key) => mapping.value[key]);
    if (targets.some((val) => !destinations.value.some((field) => label(field) === val))) {
      return "Escolha o destino de cada campo.";
    }
    return new Set(targets).size === targets.length
      ? ""
      : "Use destinos diferentes para campos distintos.";
  });

  let generation = 0;
  function clear() {
    generation++;
    pending.value = false;
    selected.value = "";
    publications.value = undefined;
    error.value = "";
  }
  watch(
    selected,
    () => {
      newId.value = current.value?.metric.id ?? "";
      mapping.value = {};
    },
    { flush: "sync" },
  );
  watch(
    () => [
      props.root,
      props.revision,
      props.disabled,
      training.value,
      training.value.sourceId,
      training.value.dialect,
    ],
    clear,
    { flush: "sync" },
  );
  // Vue delivers the new training and the parent's dirty flag in the same render.
  // Clear the copy notice only after editing finishes, never between those updates.
  watch(
    () => props.disabled,
    (disabled) => {
      if (!disabled) copied.value = false;
    },
  );
  onScopeDispose(clear);

  async function request(copy = false) {
    if (props.disabled || pending.value) {
      return;
    }
    const entry = current.value;
    if (copy && (!entry || block.value || invalid.value)) {
      return;
    }
    if (!copy) {
      clear();
    }
    const ticket = generation;
    pending.value = true;
    copied.value = false;
    try {
      const body: {
        expectedRevision: number;
        expectedPublication?: Pick<IndicatorPublication, "skillId" | "id" | "hash">;
      } = { expectedRevision: props.revision };
      if (copy && entry) {
        const { skillId, id, hash } = entry.publication;
        body.expectedPublication = { skillId, id, hash };
      }
      const result = await props.api<IndicatorDirectory>(props.root + "/indicadores", body);
      if (generation !== ticket) {
        return;
      }
      if (
        result.revision !== props.revision ||
        result.sourceId !== training.value.sourceId ||
        result.dialect !== training.value.dialect
      ) {
        throw new Error();
      }
      if (!copy) {
        publications.value = result.publications;
        return;
      }
      const publication = result.publications[0];
      if (
        !entry ||
        current.value !== entry ||
        block.value ||
        invalid.value ||
        result.publications.length !== 1 ||
        JSON.stringify(publication) !== JSON.stringify(entry.publication)
      ) {
        throw new Error();
      }
      const mapField = (field: Field) => ({
        ...destinations.value.find((item) => label(item) === mapping.value[label(field)])!,
      });
      const metric = structuredClone(entry.metric);
      metric.id = newId.value;
      metric.inputs = metric.inputs.map(mapField);
      metric.grain = metric.grain.map(mapField);
      const semantics = training.value.semantics ?? {
        version: 1 as const,
        synonyms: [],
        metrics: [],
      };
      training.value = {
        ...training.value,
        semantics: { ...semantics, metrics: [...semantics.metrics, metric] },
      };
      clear();
      copied.value = true;
    } catch (cause) {
      if (generation !== ticket) {
        return;
      }
      clear();
      error.value =
        cause instanceof ConsoleRequestError
          ? cause.message
          : "Não foi possível confirmar os indicadores. Confira a sessão, a revisão e as publicações.";
    } finally {
      if (ticket === generation) {
        pending.value = false;
      }
    }
  }
  return {
    publications,
    pending,
    error,
    copied,
    selected,
    newId,
    mapping,
    entries,
    current,
    differences,
    fields,
    destinations,
    block,
    invalid,
    clear,
    request,
  };
}
