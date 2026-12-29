<script setup lang="ts">
import { computed } from "vue";
import type { Training } from "./model";
import {
  indicatorDetails,
  useIndicatorDictionary,
  type IndicatorProps,
} from "./use-indicator-dictionary";
import TrainingShortcuts from "./TrainingShortcuts.vue";

const props = defineProps<IndicatorProps>();
const training = defineModel<Training>("training", { required: true });
const {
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
} = useIndicatorDictionary(props, training);
const missing = computed(() => publications.value?.filter((p) => !p.metrics.length) ?? []);
</script>

<template>
  <details
    class="training-help indicator-directory"
    @toggle="!($event.target as HTMLDetailsElement).open && clear()"
  >
    <summary>Dicionário de indicadores</summary>
    <p>Confira as definições publicadas desta persona e escolha uma para adaptar ao rascunho.</p>
    <div v-if="copied" class="notice" role="status">
      Indicador copiado para a edição local. Revise a métrica e salve o rascunho.
      <TrainingShortcuts label="Revisar a cópia" :sections="[['semantics', 'Ir às métricas']]" />
    </div>
    <p v-else-if="disabled" class="field-help">
      Conclua a edição e salve o rascunho para consultar indicadores.
    </p>
    <button type="button" class="secondary" :disabled="disabled || pending" @click="request()">
      {{ publications ? "Atualizar indicadores" : "Listar indicadores" }}
    </button>
    <p v-if="pending" role="status">Conferindo as publicações…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="publications">
      <p v-if="!entries.length" role="status">Nenhuma definição de indicador disponível.</p>
      <details v-if="missing.length">
        <summary>Consultas sem métricas declaradas ({{ missing.length }})</summary>
        <ul>
          <li v-for="item in missing" :key="item.id">
            {{ item.name }} · {{ item.sourceName }} · Revisão {{ item.revision }}
          </li>
        </ul>
      </details>
      <fieldset v-if="entries.length" :disabled="pending || disabled">
        <legend>Indicadores publicados</legend>
        <label
          >Escolher indicador
          <select v-model="selected">
            <option value="">Selecione uma definição</option>
            <option v-for="item in entries" :key="item.key" :value="item.key">
              {{ item.metric.name }} · {{ item.publication.sourceName }} ·
              {{ item.publication.name }} · Rev. {{ item.publication.revision }} ·
              {{ item.metric.id }}
            </option>
          </select>
        </label>
        <template v-if="current">
          <h3>{{ current.metric.name }}</h3>
          <p>
            {{ current.publication.name }} · {{ current.publication.sourceName }} ·
            {{ current.publication.dialect }} · Revisão {{ current.publication.revision }}
          </p>
          <details>
            <summary>Identificação da publicação</summary>
            <p>Base {{ current.publication.sourceId }}</p>
            <p>Publicação {{ current.publication.id }}</p>
            <p>
              Hash <code>{{ current.publication.hash }}</code>
            </p>
          </details>
          <dl>
            <div v-for="(value, title) in indicatorDetails(current.metric)" :key="title">
              <dt>{{ title }}</dt>
              <dd>{{ value }}</dd>
            </div>
          </dl>
          <div v-if="differences.length" class="notice" role="status">
            <strong>Há definições diferentes com este nome.</strong>
            <details v-for="other in differences" :key="other.key">
              <summary>
                Comparar com {{ other.publication.name }} · {{ other.publication.sourceName }} ·
                Rev. {{ other.publication.revision }}
              </summary>
              <dl>
                <div v-for="change in other.changes" :key="change.label">
                  <dt>{{ change.label }}</dt>
                  <dd>{{ change.value }}</dd>
                </div>
              </dl>
            </details>
          </div>
          <p v-if="block" class="field-help">{{ block }}</p>
          <template v-else>
            <h3>Adaptar ao rascunho</h3>
            <p>
              Associe os campos e o grão da medida. A cópia local mantém as regras do indicador e
              não transfere testes, aprovações ou permissões.
            </p>
            <label
              >Identificador no rascunho
              <input v-model="newId" maxlength="64" autocomplete="off" />
            </label>
            <div class="indicator-fields">
              <label v-for="field in fields" :key="field"
                >Destino de {{ field }}
                <select v-model="mapping[field]">
                  <option :value="undefined">Escolha um campo</option>
                  <option
                    v-for="dest in destinations"
                    :key="dest.table + '.' + dest.column"
                    :value="dest.table + '.' + dest.column"
                  >
                    {{ dest.table }}.{{ dest.column }}
                  </option>
                </select>
              </label>
            </div>
            <p v-if="invalid" role="status" class="field-help">{{ invalid }}</p>
            <button type="button" :disabled="!!invalid || pending" @click="request(true)">
              Copiar indicador para edição
            </button>
          </template>
        </template>
      </fieldset>
    </template>
  </details>
</template>

<style scoped>
.indicator-directory {
  overflow-wrap: anywhere;
}
.indicator-fields,
dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: 1rem;
}
dl div,
.indicator-fields label {
  min-width: 0;
}
dt {
  font-weight: 600;
}
dd {
  margin: 0.25rem 0 0;
}
</style>
