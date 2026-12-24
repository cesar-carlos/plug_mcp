<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { assertGrantedPublication, assertTokenPersona } from "./mcp-client";
import { queryParameters } from "./query-parameters";
import type { Publication, QueryResult } from "./model";
const props = defineProps<{
  personaId: string;
  bearer: string;
  busy: boolean;
  publications: Record<string, Publication>;
  granted: { id: string; publicationId: string; hash: string }[];
  mcp: <T>(tool: string, args: unknown) => Promise<T>;
}>();
const options = computed(() =>
  Object.entries(props.publications).filter(
    ([id, p]) =>
      props.granted.some((g) => g.id === id && p.id === g.publicationId && p.hash === g.hash) &&
      !p.suspendedAt,
  ),
);
const blank = () => ({ skill: "", values: {} as Record<string, string> });
const entries = ref([blank(), blank()]);
const source = computed(() => props.publications[entries.value[0]?.skill ?? ""]?.package.sourceId);
const available = computed(() =>
  options.value.filter(([, p]) => p.package.sourceId === source.value),
);
const rows = ref<QueryResult[]>([]),
  message = ref(""),
  pending = ref(false);
let version = 0;
function invalidate() {
  version++;
  rows.value = [];
  message.value = "";
  pending.value = false;
}
watch(
  [() => props.bearer, () => props.personaId, options],
  () => {
    entries.value = [blank(), blank()];
    invalidate();
  },
  { flush: "sync" },
);
watch(entries, invalidate, { deep: true, flush: "sync" });
function change(index: number) {
  entries.value[index].values = {};
  if (!index) entries.value.splice(1, entries.value.length - 1, blank());
}
async function submit() {
  if (props.busy || pending.value || !props.bearer || !source.value) return;
  invalidate();
  const current = version;
  pending.value = true;
  try {
    const itens = entries.value.map(({ skill, values }) => {
      const p = props.publications[skill];
      if (!p || p.package.sourceId !== source.value) throw Error();
      assertGrantedPublication(props.granted, skill, p);
      return {
        skillId: skill,
        publicationId: p.id,
        params: queryParameters(p.package.training.parameters, values, {}),
      };
    });
    const context = await props.mcp<{ id: string }>("obter_contexto_persona", {});
    if (version !== current) return;
    assertTokenPersona(context, props.personaId);
    const response = await props.mcp<{ resultados: QueryResult[]; fonteId: string }>(
      "consultar_publicacoes_em_lote",
      { fonteId: source.value, itens },
    );
    if (version !== current) return;
    if (
      response.fonteId !== source.value ||
      response.resultados.length !== itens.length ||
      response.resultados.some(
        (r, i) =>
          r.provenance.sourceId !== source.value ||
          r.provenance.publications.length !== 1 ||
          r.provenance.publications[0]?.id !== itens[i]?.publicationId,
      )
    )
      throw Error();
    rows.value = response.resultados;
  } catch {
    if (version === current)
      message.value =
        "Não foi possível concluir o lote. Confira os filtros, as permissões e o suporte do agente. Nenhuma consulta será reenviada automaticamente.";
  } finally {
    if (version === current) pending.value = false;
  }
}
</script>
<template>
  <details
    v-if="options.length"
    @toggle="($event.target as HTMLDetailsElement).open || invalidate()"
  >
    <summary>Consultar em lote</summary>
    <p>
      Escolha de 2 a 4 consultas da mesma base. Você pode comparar filtros diferentes. O limite
      total de até 100 linhas é dividido entre as consultas. As leituras podem ocorrer em momentos
      diferentes.
    </p>
    <form @submit.prevent="submit">
      <fieldset :disabled="busy || pending">
        <div v-for="(entry, i) in entries" :key="i">
          <label
            >Consulta {{ i + 1
            }}<select
              v-model="entry.skill"
              required
              :disabled="i > 0 && !source"
              @change="change(i)"
            >
              <option value="">Escolha um modelo publicado</option>
              <option v-for="[id, p] in i ? available : options" :key="id" :value="id">
                {{ p.package.name }} · {{ id }}
              </option>
            </select></label
          >
          <label
            v-for="field in publications[entry.skill]?.package.training.parameters"
            :key="field.name"
          >
            {{ field.meaning }} ({{ field.name }})
            <select
              v-if="field.type === 'boolean'"
              v-model="entry.values[field.name]"
              :required="field.required"
            >
              <option value="">Escolha</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
            <input
              v-else
              v-model="entry.values[field.name]"
              :required="field.required"
              autocomplete="off"
            />
          </label>
          <button
            v-if="entries.length > 2 && i > 0"
            type="button"
            class="secondary"
            @click="entries.splice(i, 1)"
          >
            Remover consulta {{ i + 1 }}
          </button>
        </div>
        <button
          v-if="entries.length < 4"
          type="button"
          class="secondary"
          @click="entries.push(blank())"
        >
          Adicionar consulta
        </button>
        <button type="submit" :disabled="entries.some((e) => !e.skill)">
          {{ pending ? "Consultando…" : "Executar lote de leitura" }}
        </button>
      </fieldset>
    </form>
    <p v-if="message" role="alert">{{ message }}</p>
    <article v-for="(result, i) in rows" :key="i">
      <h4>Consulta {{ i + 1 }} · {{ result.rows.length }} registros</h4>
      <p v-if="!result.completeness.complete" class="notice">
        Resultado parcial. Não use como total.
      </p>
      <div style="overflow-x: auto">
        <table>
          <thead>
            <tr>
              <th v-for="col in result.columns" :key="col">{{ col }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, n) in result.rows" :key="n">
              <td v-for="col in result.columns" :key="col">{{ row[col] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>
  </details>
</template>
