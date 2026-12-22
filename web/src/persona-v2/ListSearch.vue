<script setup lang="ts">
import { ref, useId } from "vue";
import UiIcon from "./UiIcon.vue";
defineProps<{
  modelValue: string;
  label: string;
  matches: number;
  total: number;
  placeholder?: string;
  emptyHint?: string;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const hint = useId();
const input = ref<HTMLInputElement>();
const inputId = useId();
function clear(): void {
  emit("update:modelValue", "");
  input.value?.focus();
}
</script>
<template>
  <div class="list-search">
    <label :for="inputId">{{ label }}</label>
    <div class="list-search-controls">
      <UiIcon name="search" />
      <input
        :id="inputId"
        ref="input"
        :placeholder="placeholder || label"
        type="search"
        :value="modelValue"
        :aria-describedby="hint"
        autocomplete="off"
        data-1p-ignore
        data-lpignore="true"
        @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
      />
      <button
        v-if="modelValue"
        type="button"
        class="secondary"
        :aria-label="`Limpar ${label.toLocaleLowerCase('pt-BR')}`"
        @click="clear"
      >
        Limpar busca
      </button>
    </div>
    <p :id="hint" role="status" aria-live="polite">
      <template v-if="modelValue.trim()"
        >{{ matches }} de {{ total }} registros correspondem à busca.</template
      >
      <template v-else
        >{{ total }} {{ total === 1 ? "registro disponível" : "registros disponíveis" }}.</template
      >
      <span v-if="modelValue.trim() && !matches" class="search-empty">{{
        emptyHint || "Nenhum resultado. Limpe a busca ou use outro nome."
      }}</span>
    </p>
  </div>
</template>
