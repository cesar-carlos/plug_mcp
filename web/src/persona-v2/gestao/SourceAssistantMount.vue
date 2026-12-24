<script setup lang="ts">
import { W02_SOURCE_ASSISTANT_MOUNT } from "./contracts";
defineProps<{
  accountRef: string;
  agentId: string;
  requestId: string;
  personaId: string;
}>();
const emit = defineEmits<{ open: [] }>();
</script>
<template>
  <!-- P00: não unificar se7e:source-connection-handoff com este ponto de montagem. -->
  <section
    :id="W02_SOURCE_ASSISTANT_MOUNT"
    class="source-assistant-mount"
    aria-labelledby="w02-mount-title"
  >
    <h3 id="w02-mount-title">Conectar base</h3>
    <p>
      Selecione “Abrir cadastro da base” em um pedido aprovado para usar a conta e o agente
      escolhidos.
    </p>
    <p v-if="!personaId" class="notice">
      Escolha ou crie uma persona para vincular a fonte. Pedir acesso não cria a base.
    </p>
    <p v-else class="field-help">
      Conta {{ accountRef || "não selecionada" }} · agente {{ agentId || "não selecionado" }}
      <template v-if="requestId"> · pedido {{ requestId }}</template>
    </p>
    <button type="button" class="secondary" :disabled="!personaId" @click="emit('open')">
      Ir para Bases
    </button>
  </section>
</template>
