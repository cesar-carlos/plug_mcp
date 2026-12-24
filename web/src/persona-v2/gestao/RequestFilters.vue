<script setup lang="ts">
import ListSearch from "../ListSearch.vue";
import type { AgentSummary, RequestFilters, RequestStatus } from "./types";
const filters = defineModel<RequestFilters>({ required: true });
defineProps<{
  agents: readonly AgentSummary[];
  matches: number;
  total: number;
  disabled: boolean;
}>();
const emit = defineEmits<{ apply: [] }>();
const statuses: { value: RequestStatus | ""; label: string }[] = [
  { value: "", label: "Todas as situações" },
  { value: "pending", label: "Pendente" },
  { value: "approved", label: "Aprovado" },
  { value: "rejected", label: "Recusado" },
  { value: "expired", label: "Vencido" },
  { value: "revoked", label: "Revogado" },
];
</script>
<template>
  <fieldset :disabled="disabled" class="request-filters">
    <legend>Filtros</legend>
    <label
      >Situação
      <select
        :value="filters.status"
        @change="
          filters = {
            ...filters,
            status: ($event.target as HTMLSelectElement).value as RequestStatus | '',
          }
        "
      >
        <option v-for="item in statuses" :key="item.label" :value="item.value">
          {{ item.label }}
        </option>
      </select>
    </label>
    <label
      >Agente
      <select
        :value="filters.agentId"
        @change="filters = { ...filters, agentId: ($event.target as HTMLSelectElement).value }"
      >
        <option value="">Todos os agentes</option>
        <option v-for="agent in agents" :key="agent.agentId" :value="agent.agentId">
          {{ agent.displayName }}
        </option>
      </select>
    </label>
    <ListSearch
      :model-value="filters.query"
      label="Buscar pedidos"
      placeholder="Conta ou agente"
      :matches="matches"
      :total="total"
      empty-hint="Nenhum resultado. Limpe a busca ou use outro nome."
      @update:model-value="filters = { ...filters, query: $event }"
    />
    <button type="button" class="secondary" @click="emit('apply')">Aplicar filtros</button>
  </fieldset>
</template>
