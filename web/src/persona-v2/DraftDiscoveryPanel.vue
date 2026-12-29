<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { knowledgeKindLabel, knowledgeOriginLabel } from "./knowledge-explorer";
import { ConsoleRequestError } from "./model";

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
const failure = ref("");
const input = ref<HTMLInputElement>();
const comparison = ref<DiscoveryComparison>();
const previewSize = 3;
const expanded = ref<boolean[]>([]);
const changes = computed(() => {
  const result = comparison.value;
  if (!result?.published) return;
  const published = new Set(result.published.matchedTerms);
  const draft = new Set(result.draft.matchedTerms);
  return {
    added: [...draft].filter((term) => !published.has(term)).join(", "),
    removed: [...published].filter((term) => !draft.has(term)).join(", "),
  };
});
let generation = 0;
function clear() {
  generation++;
  pending.value = false;
  failure.value = "";
  comparison.value = undefined;
  expanded.value = [];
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
  } catch (cause) {
    if (request !== generation) return;
    if (cause instanceof ConsoleRequestError && cause.status === 409) {
      failure.value =
        cause.code === "OPERATION_CONFLICT"
          ? "A revisão não pôde ser confirmada. Use “Recarregar treinamento” e confira a versão antes de comparar."
          : "Não foi possível validar o rascunho para a simulação. Confira a estrutura, os parâmetros e os exemplos do treinamento. Em “Casos e relatórios da consulta”, consulte o estado do pacote.";
    } else {
      failure.value = "Prévia indisponível. Confira a sessão, a base e a revisão do treinamento.";
    }
    if (cause instanceof ConsoleRequestError) failure.value += cause.supportReference;
  } finally {
    if (request === generation) pending.value = false;
  }
}
</script>
<template>
  <details class="training-help" @toggle="!($event.target as HTMLDetailsElement).open && reset()">
    <summary>Simular descoberta da consulta</summary>
    <p>
      Veja quais termos da pergunta aparecem no rascunho salvo e na publicação desta consulta. A
      simulação não executa SQL, não publica e não verifica o acesso do consumidor.
    </p>
    <p v-if="disabled" class="field-help">Conclua a edição e salve o rascunho para simular.</p>
    <form aria-label="Simular descoberta" :aria-busy="pending" @submit.prevent="compare">
      <label
        >Pergunta de exemplo
        <input
          ref="input"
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
      <button
        type="button"
        class="secondary"
        :disabled="!question"
        @click="
          reset();
          input?.focus();
        "
      >
        Limpar simulação
      </button>
    </form>
    <p role="status">
      {{ pending ? "Comparando versões…" : comparison ? "Comparação concluída." : "" }}
    </p>
    <p v-if="failure" class="error" role="alert">{{ failure }}</p>
    <div v-if="changes" class="field-help" role="status">
      <p v-if="changes.added">
        Só no rascunho · <strong>{{ changes.added }}</strong>
      </p>
      <p v-if="changes.removed">
        Só na publicação · <strong>{{ changes.removed }}</strong>
      </p>
      <p v-if="!changes.added && !changes.removed && comparison?.draft.matchedTerms.length">
        Os mesmos termos aparecem nas duas versões.
      </p>
    </div>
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
            <ol v-if="version.items.length">
              <li
                v-for="(item, i) in expanded[index]
                  ? version.items
                  : version.items.slice(0, previewSize)"
                :key="i"
              >
                {{ knowledgeKindLabel(item.kind) }} ·
                {{ item.origin === "rascunho" ? "Rascunho" : knowledgeOriginLabel(item.origin) }} —
                {{ item.label }} ({{ item.matchedTerms.join(", ") }})
              </li>
            </ol>
            <button
              v-if="version.items.length > previewSize"
              type="button"
              class="secondary"
              :aria-expanded="!!expanded[index]"
              @click="expanded[index] = !expanded[index]"
            >
              {{
                expanded[index]
                  ? "Recolher itens"
                  : `Mostrar todos os ${version.items.length} itens`
              }}
              {{ index ? "do rascunho" : "da publicação" }}
            </button>
            <p v-if="!version.complete">Há mais itens nesta versão. Refine a pergunta.</p>
          </template>
        </template>
        <p v-else>Sem versão publicada para comparar.</p>
      </section>
    </div>
  </details>
</template>
<style scoped>
form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 12px;
}
form label {
  flex: 1 1 18rem;
  min-width: 0;
}
form label,
form button {
  margin: 0;
}
.field-help {
  overflow-wrap: anywhere;
}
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
