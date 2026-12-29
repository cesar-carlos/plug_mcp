<script setup lang="ts">
import { onUnmounted, ref, watch } from "vue";
import { knowledgeKindLabel, knowledgeOriginLabel } from "./knowledge-explorer";

import type { DiscoveryComparison } from "../../../src/domain/persona-v2/knowledge-context";
const props = defineProps<{
  root: string;
  revision: number;
  publicationId: string | null;
  api: <T>(url: string, body?: unknown) => Promise<T>;
  disabled: boolean;
}>();
const question = ref("");
const pending = ref(false);
const failed = ref(false);
const comparison = ref<DiscoveryComparison>();
let generation = 0;
function clear() {
  generation++;
  pending.value = false;
  failed.value = false;
  comparison.value = undefined;
}
function reset() {
  question.value = "";
  clear();
}
watch(question, clear, { flush: "sync" });
watch(() => [props.disabled, props.root, props.revision, props.publicationId], reset, {
  flush: "sync",
});
onUnmounted(clear);

async function compare() {
  if (props.disabled || pending.value || !question.value.trim()) return;
  clear();
  const request = generation;
  pending.value = true;
  try {
    const result = await props.api<DiscoveryComparison>(props.root + "/comparar-descoberta", {
      question: question.value.trim(),
      expectedRevision: props.revision,
      expectedPublicationId: props.publicationId,
    });
    if (request === generation) {
      if (result.draft.revision !== props.revision) throw new Error();
      comparison.value = result;
    }
  } catch {
    if (request === generation) failed.value = true;
  } finally {
    if (request === generation) pending.value = false;
  }
}
</script>
<template>
  <details class="training-help" @toggle="!($event.target as HTMLDetailsElement).open && reset()">
    <summary>Simular descoberta da consulta</summary>
    <p>
      Compare apenas esta consulta. A simulação não executa SQL, publica ou verifica o acesso de um
      consumidor.
    </p>
    <p v-if="disabled" class="field-help">Conclua a edição e salve o rascunho para simular.</p>
    <form aria-label="Simular descoberta" @submit.prevent="compare">
      <label
        >Pergunta de exemplo
        <input
          v-model="question"
          required
          maxlength="2000"
          :disabled="disabled"
          autocomplete="off"
          placeholder="Ex. Vendas por UF"
        />
      </label>
      <button class="secondary" :disabled="disabled || !question.trim() || pending">
        Comparar versões
      </button>
      <button type="button" class="secondary" :disabled="!question" @click="reset">
        Limpar simulação
      </button>
    </form>
    <p role="status">
      {{ pending ? "Comparando versões…" : comparison ? "Comparação concluída." : "" }}
    </p>
    <p v-if="failed" role="alert">
      Prévia indisponível. Confira a sessão, a base e a revisão do treinamento.
    </p>
    <div v-if="comparison" class="discovery-versions">
      <section v-for="(version, index) in [comparison.published, comparison.draft]" :key="index">
        <h4>{{ index ? "Rascunho salvo" : "Versão publicada" }}</h4>
        <template v-if="version">
          <p>{{ version.name }} · Revisão {{ version.revision }} · {{ version.source }}</p>
          <p>{{ version.purpose }}</p>
          <p v-if="!version.matchedTerms.length">Nenhum termo encontrado nesta versão.</p>
          <template v-else>
            <p>
              Termos encontrados — <strong>{{ version.matchedTerms.join(", ") }}</strong>
            </p>
            <p v-if="!version.items.length">Correspondência apenas no identificador ou na base.</p>
            <ol>
              <li v-for="(item, i) in version.items" :key="i">
                {{ knowledgeKindLabel(item.kind) }} ·
                {{ item.origin === "rascunho" ? "Rascunho" : knowledgeOriginLabel(item.origin) }} —
                {{ item.label }} ({{ item.matchedTerms.join(", ") }})
              </li>
            </ol>
            <p v-if="!version.complete">Há mais itens nesta versão. Refine a pergunta.</p>
          </template>
        </template>
        <p v-else>Sem versão publicada para comparar.</p>
      </section>
    </div>
  </details>
</template>
<style scoped>
.discovery-versions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
  gap: 1rem;
  overflow-wrap: anywhere;
}
.discovery-versions section {
  min-width: 0;
  margin: 0;
}
</style>
