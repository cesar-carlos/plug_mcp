import { effectScope, nextTick, reactive, ref } from "vue";
import { expect, it } from "vitest";
import { ConsoleRequestError, emptyTraining, type Training } from "./model";
import {
  useIndicatorDictionary,
  type IndicatorDirectory,
  type IndicatorProps,
} from "./use-indicator-dictionary";

const metric = {
  name: "Faturamento líquido",
  id: "net_sales",
  definition: "Total líquido",
  aggregation: "sum" as const,
  inputs: [{ table: "sales", column: "amount" }],
  grain: [{ table: "sales", column: "id" }],
  unit: "BRL",
  timePolicy: "Emissão",
  filters: ["Confirmadas"],
  nullPolicy: "Ignorar",
  negativePolicy: "Abater devoluções",
  reconciliation: "Conferir com o cabeçalho",
};
const publication = {
  id: "p",
  skillId: "s",
  hash: "a".repeat(64),
  revision: 3,
  name: "Vendas",
  sourceName: "Sul",
  sourceId: "south",
  dialect: "mssql",
  metrics: [metric],
};
const directory: IndicatorDirectory = {
  revision: 4,
  sourceId: "south",
  dialect: "mssql",
  publications: [
    publication,
    {
      ...publication,
      id: "p2",
      skillId: "s2",
      sourceId: "north",
      hash: "b".repeat(64),
      sourceName: "Norte",
      metrics: [{ ...metric, negativePolicy: "Conciliar à parte" }],
    },
    { ...publication, id: "p3", skillId: "s3", metrics: [] },
  ],
};
const rechecked = { ...directory, publications: [publication] };

function setup() {
  const scope = effectScope();
  const training = ref<Training>({
    ...emptyTraining(),
    sourceId: "south",
    columns: [
      { table: "orders", name: "value", meaning: "Total", classification: "livre" },
      { table: "orders", name: "key", meaning: "Pedido", classification: "livre" },
      { table: "orders", name: "secret", meaning: "Segredo", classification: "segredo" },
      { table: "orders", name: "inferred", meaning: "Inferido", classification: "inferido" },
      { table: "orders", name: "doc", meaning: "Documento", classification: "pessoal" },
    ],
  });
  const calls: { path: string; body: unknown }[] = [];
  const props = reactive<IndicatorProps>({
    root: "/skills/d",
    revision: 4,
    disabled: false,
    async api<T>(path: string, body: unknown) {
      calls.push({ path, body });
      return structuredClone(calls.length === 1 ? directory : rechecked) as T;
    },
  });
  const state = scope.run(() => useIndicatorDictionary(props, training))!;
  function choose() {
    state.selected.value = "p/net_sales";
    state.mapping.value = { "sales.amount": "orders.value", "sales.id": "orders.key" };
  }
  return { scope, training, calls, props, state, choose };
}

it("mantém definições distintas, exige mapeamento e revalida a origem antes de editar localmente", async () => {
  const { scope, training, calls, state, choose } = setup();
  try {
    await state.request();
    expect(state.entries.value).toHaveLength(2);
    expect(state.current.value).toBeUndefined();
    state.selected.value = "p2/net_sales";
    expect(state.block.value).toMatch(/mesma base/);
    await state.request(true);
    state.selected.value = "p/net_sales";
    expect(state.differences.value[0].changes).toEqual([
      { label: "Valores negativos", value: "Conciliar à parte" },
    ]);
    expect(state.destinations.value.map((d) => d.column)).toEqual(["value", "key"]);
    expect(state.invalid.value).toMatch(/destino/);
    await state.request(true);
    choose();
    state.mapping.value["sales.id"] = "orders.value";
    expect(state.invalid.value).toMatch(/diferentes/);
    await state.request(true);
    expect(calls).toHaveLength(1);
    choose();
    const origin = state.current.value!.metric;
    await state.request(true);
    expect(calls).toEqual([
      { path: "/skills/d/indicadores", body: { expectedRevision: 4 } },
      {
        path: "/skills/d/indicadores",
        body: {
          expectedRevision: 4,
          expectedPublication: { skillId: "s", id: "p", hash: publication.hash },
        },
      },
    ]);
    expect(training.value.semantics).toEqual({
      version: 1,
      synonyms: [],
      metrics: [
        {
          ...metric,
          inputs: [{ table: "orders", column: "value" }],
          grain: [{ table: "orders", column: "key" }],
        },
      ],
    });
    origin.filters.push("Mudança");
    expect(training.value.semantics?.metrics[0].filters).toEqual(["Confirmadas"]);
    expect(state.copied.value).toBe(true);
  } finally {
    scope.stop();
  }
});

it("mantém a confirmação quando o pai recebe a nova edição antes de marcar o rascunho como alterado", async () => {
  const { scope, state, training, props, choose } = setup();
  try {
    await state.request();
    choose();
    await state.request(true);
    training.value = { ...training.value };
    props.disabled = true;
    await nextTick();
    expect(state.copied.value).toBe(true);
    props.disabled = false;
    await nextTick();
    expect(state.copied.value).toBe(false);
  } finally {
    scope.stop();
  }
});

it("preserva o identificador já usado, sinônimos e campos locais", async () => {
  const { scope, state, training, choose, calls } = setup();
  try {
    training.value.semantics = {
      version: 1,
      synonyms: ["faturado"],
      metrics: [structuredClone(metric)],
    };
    await state.request();
    choose();
    expect(state.invalid.value).toMatch(/já existe/);
    await state.request(true);
    state.newId.value = "NOVA CÓPIA";
    await state.request(true);
    expect(calls).toHaveLength(1);
    state.newId.value = "net_sales_2";
    await state.request(true);
    expect(training.value.semantics.synonyms).toEqual(["faturado"]);
    expect(training.value.semantics.metrics.map((m) => m.id)).toEqual(["net_sales", "net_sales_2"]);
  } finally {
    scope.stop();
  }
});

it.each(["hash", "origem", "dialeto", "revisão", "suspensão", "acesso"])(
  "descarta toda a prévia após mudança de %s",
  async (reason) => {
    const { scope, state, training, choose, props } = setup();
    try {
      await state.request();
      choose();
      props.api = async <T>() => {
        const response = structuredClone(rechecked);
        if (reason === "hash") {
          response.publications[0].hash = "c".repeat(64);
        }
        if (reason === "origem") {
          response.sourceId = "north";
        }
        if (reason === "dialeto") {
          response.publications[0].dialect = "postgres";
        }
        if (reason === "revisão") {
          response.revision++;
        }
        if (reason === "suspensão") {
          response.publications = [];
        }
        if (reason === "acesso") {
          throw new ConsoleRequestError("Acesso revogado", "AUTHORIZATION_DENIED", 403);
        }
        return response as T;
      };
      await state.request(true);
      expect(training.value.semantics).toBeUndefined();
      expect(state.entries.value).toEqual([]);
      expect(state.error.value).not.toBe("");
    } finally {
      scope.stop();
    }
  },
);

it.each(["edição", "troca de persona", "fonte", "fechamento"])(
  "ignora revalidação tardia após %s",
  async (reason) => {
    const { scope, state, training, choose, props } = setup();
    try {
      await state.request();
      choose();
      let count = 0;
      let finish!: (v: unknown) => void;
      const held = new Promise((resolve) => {
        finish = resolve;
      });
      props.api = async <T>() => {
        count++;
        return (await held) as T;
      };
      const copying = state.request(true);
      await state.request(true);
      expect(count).toBe(1);
      if (reason === "edição") {
        props.disabled = true;
        props.disabled = false;
      }
      if (reason === "troca de persona") {
        props.root = "/other";
        props.root = "/skills/d";
      }
      if (reason === "fonte") {
        training.value.sourceId = "north";
        training.value.sourceId = "south";
      }
      if (reason === "fechamento") {
        scope.stop();
      }
      finish(rechecked);
      await copying;
      expect(training.value.semantics).toBeUndefined();
      expect(state.copied.value).toBe(false);
      expect(state.error.value).toBe("");
    } finally {
      scope.stop();
    }
  },
);
