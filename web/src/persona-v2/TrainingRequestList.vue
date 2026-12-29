<script setup lang="ts">
import { useTrainingRequests } from "./use-training-requests";
const props = defineProps<{
  personaBase: string;
  api: <T>(url: string) => Promise<T>;
  run: (action: () => Promise<void>) => Promise<void>;
}>();
const { requests, next, selectedId, synthesis, loadRequests, openRequest, closeRequest } =
  useTrainingRequests(props, props.run);
</script>

<template>
  <section aria-label="Pedidos de treinamento">
    <h3>Pedidos de treinamento</h3>
    <p>
      Lacunas encaminhadas sem item publicado adequado. O comprovante confirma apenas o registro. A
      síntese pode ser consultada por até 24 horas.
    </p>
    <button type="button" class="secondary" @click="loadRequests()">
      {{ requests ? "Atualizar pedidos" : "Consultar pedidos" }}
    </button>
    <p v-if="requests && !requests.length" role="status">Nenhum pedido nesta página.</p>
    <ul v-if="requests?.length">
      <li v-for="item in requests" :key="item.id">
        <button
          type="button"
          class="secondary"
          :aria-expanded="selectedId === item.id"
          @click="selectedId === item.id ? closeRequest() : openRequest(item.id)"
        >
          {{ item.gap }} · {{ new Date(item.createdAt).toLocaleString() }}
          {{ item.expired ? " · Síntese expirada" : "" }}
        </button>
        <article v-if="selectedId === item.id" aria-label="Pedido selecionado">
          <p class="technical-value">Comprovante {{ item.id }}</p>
          <p v-if="item.skillId" class="technical-value">Skill {{ item.skillId }}</p>
          <template v-if="synthesis">
            <p><strong>Intenção</strong> {{ synthesis.intent }}</p>
            <p><strong>O que falta</strong> {{ synthesis.missing }}</p>
            <p><strong>Critério sugerido</strong> {{ synthesis.acceptance }}</p>
            <p>
              Confira a cobertura da skill antes de editar. Crie um caso sintético independente no
              treinamento. Evite copiar a síntese, conversas, SQL ou dados reais para o histórico.
            </p>
          </template>
          <p v-else role="status">Síntese expirada. Apenas o registro permanece disponível.</p>
          <button type="button" class="secondary" @click="closeRequest">Fechar pedido</button>
        </article>
      </li>
    </ul>
    <button v-if="next" type="button" class="secondary" @click="loadRequests(true)">
      Ver pedidos anteriores
    </button>
  </section>
</template>
