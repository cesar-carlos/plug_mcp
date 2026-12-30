<script setup lang="ts">
import { useId } from "vue";
import { validId } from "./services";
import { pageCanAct } from "./next-action";
import ListSearch from "../ListSearch.vue";
import type { AgentSummary, RequestFilters, RequestPage, RequestStatus } from "./types";
const filters = defineModel<RequestFilters>({ required: true });
const props = defineProps<{
  page: RequestPage | null;
  agents: readonly AgentSummary[];
  matches: number;
  total: number;
  disabled: boolean;
}>();
const emit = defineEmits<{ apply: [] }>();
const optionId = useId();
function apply() {
  filters.value = { ...filters.value, cursor: undefined };
  emit("apply");
}
function move(direction: 1 | -1) {
  const page = props.page;
  if (!page || !pageCanAct(page) || props.disabled) return;
  const previous = Number(page.filters.cursor ?? 1) - 1;
  const cursor = direction === 1 ? page.nextCursor : previous > 0 ? String(previous) : null;
  if (!cursor) return;
  filters.value = { ...page.filters, cursor };
  emit("apply");
}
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
      >ID do agente
      <input
        :value="filters.agentId"
        :list="optionId"
        placeholder="Todos os agentes"
        autocomplete="off"
        @input="
          filters = {
            ...filters,
            agentId: ($event.target as HTMLInputElement).value.trim().toLowerCase(),
          }
        "
      />
      <datalist :id="optionId">
        <option v-for="agent in agents" :key="agent.agentId" :value="agent.agentId">
          {{ agent.displayName }}
        </option>
      </datalist>
    </label>
    <small v-if="filters.agentId && !validId(filters.agentId)"
      >Informe um UUID válido para filtrar pelo agente.</small
    >
    <ListSearch
      :model-value="filters.query"
      label="Buscar pedidos"
      placeholder="Conta ou agente"
      :matches="matches"
      :total="total"
      empty-hint="Nenhum resultado. Limpe a busca ou use outro nome."
      @update:model-value="filters = { ...filters, query: $event }"
    />
    <button
      type="button"
      class="secondary"
      :disabled="!!filters.agentId && !validId(filters.agentId)"
      @click="apply"
    >
      Aplicar filtros
    </button>
  </fieldset>
  <nav
    v-if="page && pageCanAct(page) && (page.nextCursor || Number(page.filters.cursor) > 1)"
    class="request-actions"
    aria-label="Páginas de solicitações"
  >
    <button
      type="button"
      class="secondary"
      :disabled="disabled || !(Number(page.filters.cursor) > 1)"
      @click="move(-1)"
    >
      Página anterior
    </button>
    <span aria-live="polite">Página {{ page.filters.cursor ?? 1 }}</span>
    <button
      type="button"
      class="secondary"
      :disabled="disabled || !page.nextCursor"
      @click="move(1)"
    >
      Próxima página
    </button>
  </nav>
</template>
