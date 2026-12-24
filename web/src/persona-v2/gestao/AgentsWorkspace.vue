<script setup lang="ts">
import RequestCard from "./RequestCard.vue";
import RequestFilters from "./RequestFilters.vue";
import SourceAssistantMount from "./SourceAssistantMount.vue";
import {
  clientPermittedAction,
  observedFromRequest,
  pageIsComplete,
  requestFiltersActive,
  requestListMessage,
} from "./next-action";
import type {
  AccessAttempt,
  AccessRequest,
  AgentSummary,
  RequestFilters as Filters,
  RequestPage,
  SessionAccount,
} from "./types";
const filters = defineModel<Filters>({ required: true });
const props = defineProps<{
  agents: readonly AgentSummary[];
  page: RequestPage | null;
  listKind: "waiting" | "incomplete" | "empty" | "filtered" | "ready";
  attempts: Record<string, AccessAttempt>;
  acting: SessionAccount | undefined;
  personaId: string;
  busy: boolean;
  unavailable: string;
}>();
const emit = defineEmits<{
  apply: [];
  request: [agentId: string];
  resend: [request: AccessRequest];
  reopen: [request: AccessRequest];
  follow: [];
  check: [attemptId: string];
  configure: [request: AccessRequest];
  openSource: [];
}>();
function requestFor(agentId: string): AccessRequest | undefined {
  return props.page?.items.find((item) => item.agentId === agentId);
}
function actionFor(agent: AgentSummary) {
  const request = requestFor(agent.agentId);
  return clientPermittedAction(
    observedFromRequest(request, {
      accountStatus: props.acting?.status ?? "unknown",
      pageComplete: pageIsComplete(props.page),
      resendAllowed: request?.resendAfter !== null && request !== undefined,
      reopenAllowed: false,
      ownerCurrent: true,
      responseLost: Object.values(props.attempts).some(
        (item) => item.agentId === agent.agentId && item.status === "unknown",
      ),
      filtersActive: props.page ? requestFiltersActive(props.page.filters) : false,
    }),
  );
}
</script>
<template>
  <section class="gestao-workspace" aria-labelledby="agents-title">
    <h3 id="agents-title">Agentes e solicitações</h3>
    <p>
      Pedidos desta conta autenticada. Solicitar informa nome e e-mail ao proprietário do agente.
      Aprovar ou recusar acontece na Gestão do servidor.
    </p>
    <p v-if="unavailable" class="notice" role="status">{{ unavailable }}</p>
    <RequestFilters
      v-model="filters"
      :agents="agents"
      :matches="page?.items.length ?? 0"
      :total="agents.length"
      :disabled="busy"
      @apply="emit('apply')"
    />
    <p role="status" class="notice">
      {{ requestListMessage(listKind === "waiting" ? "waiting" : listKind) }}
    </p>
    <ul class="agent-list" aria-label="Agentes da conta">
      <li v-for="agent in agents" :key="agent.agentId">
        <RequestCard
          v-if="requestFor(agent.agentId)"
          :request="requestFor(agent.agentId)!"
          :action="actionFor(agent)"
          :attempt="Object.values(attempts).find((item) => item.agentId === agent.agentId)"
          :busy="busy"
          :owner="false"
          @request="emit('request', agent.agentId)"
          @follow="emit('follow')"
          @resend="emit('resend', requestFor(agent.agentId)!)"
          @reopen="emit('reopen', requestFor(agent.agentId)!)"
          @configure="emit('configure', requestFor(agent.agentId)!)"
          @check="emit('check', $event)"
        />
        <article v-else class="request-card">
          <header>
            <h3>{{ agent.displayName }}</h3>
            <p>Sem pedido neste resultado. Página incompleta não prova ausência.</p>
          </header>
          <button
            v-if="actionFor(agent) === 'request'"
            type="button"
            :disabled="busy || listKind === 'incomplete'"
            @click="emit('request', agent.agentId)"
          >
            Solicitar acesso
          </button>
        </article>
      </li>
    </ul>
    <SourceAssistantMount
      :account-ref="acting?.accountRef ?? ''"
      :agent-id="filters.agentId"
      :request-id="requestFor(filters.agentId)?.requestId ?? ''"
      :persona-id="personaId"
      @open="emit('openSource')"
    />
  </section>
</template>
