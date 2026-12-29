<script setup lang="ts">
import { ref, watch } from "vue";
import {
  knowledgeKindLabel,
  knowledgeOriginLabel,
  type KnowledgeExplorerRun,
  type KnowledgeSearchMatch,
} from "./knowledge-explorer";
import { useKnowledgeSearch } from "./use-knowledge-search";

const props = defineProps<{
  call: <T>(tool: string, args: unknown) => Promise<T>;
  run: KnowledgeExplorerRun;
  invalidate: () => void;
  failEpoch: number;
}>();
const emit = defineEmits<{
  feedback: [match: KnowledgeSearchMatch, item: KnowledgeSearchMatch["items"][number]];
  status: [value: string];
}>();
const { question, matches, search, tied, loading } = useKnowledgeSearch(props, emit);
const input = ref<HTMLInputElement>();
const previewSize = 3;
const expanded = ref<boolean[]>([]);
watch(matches, () => {
  expanded.value = [];
});
defineExpose({ focusQuestion: () => input.value?.focus() });
function clearQuestion() {
  question.value = "";
  input.value?.focus();
}
function itemLabel(item: KnowledgeSearchMatch["items"][number]): string {
  if (item.id.startsWith("rule:metric:")) {
    return "Indicador";
  }
  return knowledgeKindLabel(item.kind);
}
</script>
<template>
  <h3>Busca inteligente</h3>
  <p class="field-help">
    Digite uma pergunta ou termos do negócio para encontrar consultas publicadas.
  </p>
  <form aria-label="Buscar conhecimento publicado" :aria-busy="loading" @submit.prevent="search">
    <label
      >Termos para encontrar conhecimento
      <input
        ref="input"
        v-model="question"
        maxlength="2000"
        autocomplete="off"
        required
        placeholder="Ex. Vendas por UF"
      />
    </label>
    <button :disabled="loading || !question.trim()">
      {{ loading ? "Buscando…" : "Buscar conhecimento" }}
    </button>
    <button v-if="question" type="button" class="secondary" @click="clearQuestion">
      Limpar pergunta
    </button>
  </form>
  <p v-if="tied" class="notice" role="status">
    Há um empate no primeiro lugar. Compare as finalidades e detalhe o que deseja consultar.
  </p>
  <p v-else-if="matches.length" class="field-help">
    A busca prioriza palavras inteiras, frases e termos comerciais revisados. Confira a finalidade
    antes de escolher uma skill.
  </p>
  <ol v-if="matches.length" class="matches" aria-label="Correspondências do conhecimento">
    <li v-for="(match, index) in matches" :key="match.publicationId">
      <strong>{{ match.name }}</strong>
      <span v-if="match.slug !== match.name" class="field-help"> · {{ match.slug }}</span>
      <p v-if="match.purpose && match.purpose !== match.name">{{ match.purpose }}</p>
      <div class="terms" aria-label="Termos encontrados">
        <span v-for="term in match.matchedTerms" :key="term">{{ term }}</span>
      </div>
      <details :open="index === 0">
        <summary>O que correspondeu à busca</summary>
        <p v-if="match.sourceIds.length" class="field-help">
          {{ match.sourceIds.length === 1 ? "Fonte" : "Fontes" }} · {{ match.sourceIds.join(", ") }}
        </p>
        <p v-if="!match.itemsComplete">
          Há outros itens nesta skill. Refine a busca ou leia o grafo.
        </p>
        <button
          v-if="match.items.length > previewSize"
          type="button"
          class="secondary"
          :aria-expanded="!!expanded[index]"
          @click="expanded[index] = !expanded[index]"
        >
          {{
            expanded[index] ? "Recolher itens" : `Mostrar os ${match.items.length} itens recebidos`
          }}
        </button>
        <ul v-if="match.items.length">
          <li
            v-for="item in expanded[index] ? match.items : match.items.slice(0, previewSize)"
            :key="item.id"
          >
            <strong>{{ itemLabel(item) }}</strong>
            <span v-if="item.label !== match.name"> · {{ item.label }}</span>
            <div class="field-help">
              {{ knowledgeOriginLabel(item.origin.kind) }}
              <span v-if="item.table">
                · {{ item.table }}<span v-if="item.column">.{{ item.column }}</span></span
              >
              <span v-if="item.matchedTerms.length < match.matchedTerms.length">
                · {{ item.matchedTerms.join(", ") }}
              </span>
            </div>
            <button type="button" class="secondary" @click="emit('feedback', match, item)">
              Registrar feedback sobre este item
            </button>
          </li>
        </ul>
        <p v-else>A correspondência está na identificação da skill ou de suas fontes.</p>
      </details>
    </li>
  </ol>
</template>
<style scoped>
form {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: end;
}
form label {
  flex: 1 1 18rem;
  min-width: 0;
  margin: 0;
}
form button {
  margin: 0;
}
.matches {
  padding-inline-start: 1.6rem;
  overflow-wrap: anywhere;
}
.matches > li {
  padding: 14px;
  margin-block: 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel-2);
}
.matches > li::marker {
  font-weight: 700;
  color: var(--accent);
}
.terms {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-block: 8px;
}
.terms span {
  background: var(--accent-soft);
  color: var(--text);
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 0.85rem;
  min-width: 0;
}
.matches ul {
  padding-inline-start: 1rem;
}
.matches ul li + li {
  margin-top: 10px;
}
.matches details {
  margin-bottom: 0;
}
</style>
