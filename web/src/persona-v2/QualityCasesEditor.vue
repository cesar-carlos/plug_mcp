<script setup lang="ts">
import { groupNames, useAIQualityCases, type EditorProps } from "./use-ai-quality-cases";

const props = defineProps<EditorProps>();
const emit = defineEmits<{
  (event: "lock" | "dirty", value: boolean): void;
  (event: "invalidate"): void;
}>();
const {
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
} = useAIQualityCases(props, emit, () => emit("invalidate"));
</script>

<template>
  <section aria-label="Casos de avaliação da IA" class="quality-cases">
    <button
      v-if="revision === undefined"
      type="button"
      class="secondary"
      :disabled="disabled || pending"
      @click="request('latest')"
    >
      Editar casos de avaliação
    </button>
    <template v-else>
      <h3>Casos de avaliação da IA</h3>
      <p>
        Use apenas perguntas e critérios fictícios, sem dados de clientes, credenciais ou SQL.
        Salvar uma versão não executa a avaliação nem altera rodadas anteriores.
      </p>
      <p>
        <strong>{{ revision ? "Versão " + revision : "Primeira versão" }}</strong> ·
        {{ items.filter((item) => item.selected).length }} de {{ items.length }} casos selecionados
      </p>
      <fieldset :disabled="disabled || pending">
        <div class="actions">
          <button type="button" class="secondary" @click="request('latest')">
            Recarregar casos
          </button>
          <button type="button" class="secondary" @click="close">Fechar editor</button>
        </div>
        <fieldset v-if="revision > 1" class="case-history">
          <legend>Histórico de casos</legend>
          <div class="actions">
            <label
              >Versão anterior<input
                v-model.number="lookup"
                type="number"
                min="1"
                :max="revision - 1"
            /></label>
            <button type="button" class="secondary" @click="request('history')">
              Consultar versão
            </button>
          </div>
          <template v-if="older">
            <p role="status">Versão {{ older.revision }} · somente leitura</p>
            <ol>
              <li v-for="item in older.cases" :key="item.id">
                <strong
                  >{{ groupNames[item.group] }} ·
                  {{ item.selected ? "selecionado" : "fora da seleção" }}</strong
                >
                <p>{{ item.question }}</p>
                <p>Critério esperado — {{ item.criterion }}</p>
              </li>
            </ol>
            <button type="button" class="secondary" @click="older = undefined">
              Ocultar versão anterior
            </button>
          </template>
        </fieldset>
        <fieldset :disabled="mustReload">
          <legend>Editar seleção</legend>
          <div class="actions">
            <label v-if="items.length"
              >Caso em edição
              <select v-model="index">
                <option v-for="(item, i) in items" :key="item.id" :value="i">
                  {{ i + 1 }} · {{ item.question.slice(0, 60) || "Novo caso"
                  }}{{ item.selected ? " · selecionado" : "" }}
                </option>
              </select>
            </label>
            <button type="button" class="secondary" :disabled="items.length >= 30" @click="add">
              Adicionar caso
            </button>
          </div>
          <p v-if="!active" class="field-help">Adicione até 30 casos por versão.</p>
          <template v-else>
            <label
              >Grupo
              <select v-model="active.group">
                <option v-for="(name, key) in groupNames" :key="key" :value="key">
                  {{ name }}
                </option>
              </select>
            </label>
            <label
              >Pergunta sintética<textarea
                v-model="active.question"
                maxlength="1500"
                rows="3"
                autocomplete="off"
              ></textarea>
            </label>
            <label
              >Critério esperado<textarea
                v-model="active.criterion"
                maxlength="1500"
                rows="3"
                autocomplete="off"
              ></textarea>
            </label>
            <label class="check"
              ><input v-model="active.selected" type="checkbox" />Selecionar para avaliação</label
            >
            <button type="button" class="secondary" @click="remove">
              Remover caso desta versão
            </button>
          </template>
          <label class="check"
            ><input
              v-model="confirmed"
              type="checkbox"
              :disabled="!dirty || !items.length"
            />Confirmo que os casos são sintéticos</label
          >
          <button
            type="button"
            :disabled="!dirty || !confirmed || !items.length"
            @click="request('save')"
          >
            Salvar nova versão
          </button>
        </fieldset>
      </fieldset>
    </template>
    <p v-if="pending" role="status">Aguarde a confirmação do servidor…</p>
    <p v-else-if="error" role="alert" class="error">{{ error }}</p>
    <p v-else-if="saved" role="status">Versão {{ revision }} salva.</p>
  </section>
</template>

<style scoped>
.quality-cases {
  margin-block: 1rem;
  overflow-wrap: anywhere;
}
.quality-cases fieldset {
  min-width: 0;
}
.quality-cases .actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: flex-end;
}
.quality-cases .actions label {
  min-width: 0;
  flex: 1 1 14rem;
  margin: 0;
}
.quality-cases .actions select {
  max-width: 100%;
}
.case-history ol {
  max-height: 20rem;
  overflow: auto;
}
</style>
