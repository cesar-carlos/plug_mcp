<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { GlobalPreview } from "./global-directory";

const props = defineProps<{ preview: GlobalPreview }>();
const emit = defineEmits<{ cancel: []; expire: []; confirm: [] }>();
const dialog = ref<HTMLDialogElement>();
let timer: number | undefined;
onMounted(() => {
  dialog.value?.showModal();
  timer = window.setTimeout(
    () => emit("expire"),
    Math.max(0, Date.parse(props.preview.expiresAt) - Date.now()),
  );
});
onBeforeUnmount(() => {
  window.clearTimeout(timer);
  dialog.value?.close();
});
</script>
<template>
  <dialog ref="dialog" aria-labelledby="global-review-title" @cancel.prevent="emit('cancel')">
    <h3 id="global-review-title">Revisar alteração global</h3>
    <template v-if="'kind' in preview.change && preview.impact.target">
      <template v-if="preview.change.kind === 'registration'">
        <p>
          <strong
            >{{ preview.change.decision === "approve" ? "Aprovar" : "Recusar" }} o cadastro de
            {{ preview.impact.target.label }}?</strong
          >
        </p>
        <p>Usuário · {{ preview.change.userId }}</p>
        <p>A decisão também encerra o pedido enviado por e-mail.</p>
      </template>
      <template v-else-if="preview.change.kind === 'revokeDevice'">
        <p><strong>Revogar notificações deste dispositivo?</strong></p>
        <p>Instalação · {{ preview.change.installationId }}</p>
        <p>Cliente · {{ preview.change.clientId }}</p>
        <p>Os avisos pendentes serão cancelados. A sessão e as cópias locais serão mantidas.</p>
      </template>
      <template v-else>
        <p>
          <strong
            >{{ preview.change.kind === "transfer" ? "Transferir" : "Reativar" }} o agente
            {{ preview.impact.target.label }}?</strong
          >
        </p>
        <p>Agente · {{ preview.change.agentId }}</p>
        <p>Titular atual · {{ preview.impact.target.ownerId }}</p>
        <template v-if="preview.change.kind === 'transfer'">
          <p>
            Novo titular · {{ preview.impact.newOwner?.label }} ({{ preview.change.newOwnerId }})
          </p>
          <p class="notice">
            A transferência encerra pedidos e revoga os vínculos e a autorização da instalação. O
            agente continuará inativo. Será necessário reativá-lo, recuperar a instalação e
            autorizar os clientes novamente.
          </p>
        </template>
        <p v-else>
          Os vínculos existentes serão preservados. Se houve transferência, o novo titular ainda
          deve recuperar a instalação e autorizar os clientes novamente.
        </p>
      </template>
    </template>
    <p v-else-if="'agentId' in preview.change">
      Desativar {{ preview.impact.name }} ({{ preview.change.agentId }}) interrompe o acesso. Os
      {{ preview.impact.links }} vínculos serão preservados.
    </p>
    <p v-else-if="'status' in preview.change">
      {{ preview.change.status === "blocked" ? "Bloquear o acesso de" : "Restaurar o acesso de" }}
      {{ preview.change.userId }} ({{ preview.impact.role }}). Estado atual ·
      {{ preview.impact.status }}.
    </p>
    <p>Confirme até {{ new Date(preview.expiresAt).toLocaleTimeString("pt-BR") }}.</p>
    <div class="access-actions">
      <button type="button" class="secondary" @click="emit('cancel')">Cancelar</button>
      <button type="button" @click="emit('confirm')">Confirmar alteração global</button>
    </div>
  </dialog>
</template>
<style scoped>
dialog {
  overflow-wrap: anywhere;
  max-height: 90dvh;
}
h3 {
  margin-top: 0;
}
</style>
