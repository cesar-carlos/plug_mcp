<script setup lang="ts">
import { onBeforeUnmount, onMounted, onUnmounted, ref } from "vue";
const props = defineProps<{
  accountName: string;
  agentName: string;
  decision: "approve" | "reject";
  revision: number;
}>();
const emit = defineEmits<{ answer: [confirm: boolean] }>();
const dialog = ref<HTMLDialogElement>();
let previous: HTMLElement | null = null;
onMounted(() => {
  previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  dialog.value?.showModal();
});
onBeforeUnmount(() => dialog.value?.close());
onUnmounted(() => {
  if (previous?.isConnected) {
    previous.focus();
  }
});
const title = props.decision === "approve" ? "Confirmar aprovação" : "Confirmar recusa";
</script>
<template>
  <dialog ref="dialog" :aria-labelledby="'decision-title'" @cancel.prevent="emit('answer', false)">
    <h2 id="decision-title">{{ title }}</h2>
    <p>
      Conta solicitante: <strong>{{ accountName }}</strong>. Agente:
      <strong>{{ agentName }}</strong>. Revisão {{ revision }}. Esta ação exige confirmação humana e
      não envia segredos.
    </p>
    <button autofocus type="button" @click="emit('answer', false)">Cancelar</button>
    <button
      :class="decision === 'reject' ? 'danger' : undefined"
      type="button"
      @click="emit('answer', true)"
    >
      {{ decision === "approve" ? "Aprovar pedido" : "Recusar pedido" }}
    </button>
  </dialog>
</template>
