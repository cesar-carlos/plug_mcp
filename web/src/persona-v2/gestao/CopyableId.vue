<script setup lang="ts">
import { ref } from "vue";
const props = defineProps<{ value: string; label: string }>();
const status = ref("");
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.value);
    status.value = "ID copiado.";
  } catch {
    status.value = "Não foi possível copiar. Use o identificador exibido.";
  }
}
</script>
<template>
  <span class="copyable-id">
    <span class="sr-only">{{ label }}</span>
    <code>{{ value }}</code>
    <button type="button" class="secondary" @click="copy">Copiar ID</button>
    <span v-if="status" role="status">{{ status }}</span>
  </span>
</template>
