<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { validId } from "./services";
import RequestCard from "./RequestCard.vue";
import RequestFilters from "./RequestFilters.vue";
import SourceAssistantMount from "./SourceAssistantMount.vue";
import {
  clientPermittedAction,
  observedFromRequest,
  pageCanAct,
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
  notice: string;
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
const agentId = ref("");
const now = ref(Date.now());
watch(
  () => props.page,
  (page, _, onCleanup) => {
    let timer: number | undefined;
    function updateTime() {
      now.value = Date.now();
      const dates = (page?.items ?? []).flatMap((row) =>
        row.status === "pending" && row.resendAfter ? [Date.parse(row.resendAfter)] : [],
      );
      const next = Math.min(...dates.filter((date) => date > now.value));
      if (Number.isFinite(next))
        timer = window.setTimeout(updateTime, Math.min(next - now.value, 2147483647));
    }
    updateTime();
    onCleanup(() => window.clearTimeout(timer));
  },
  { immediate: true },
);
watch(
  () => props.acting?.accountRef,
  () => {
    agentId.value = "";
  },
);
const normalizedId = computed(() => agentId.value.trim().toLowerCase());
const canRequest = computed(
  () =>
    props.acting?.status === "active" &&
    !props.busy &&
    !props.unavailable &&
    pageCanAct(props.page) &&
    validId(normalizedId.value) &&
    !Object.values(props.attempts).some(
      (item) => item.agentId === normalizedId.value && ["unknown", "pending"].includes(item.status),
    ),
);
function submit() {
  if (!canRequest.value) return;
  emit("request", normalizedId.value);
  agentId.value = "";
}
function actionFor(request: AccessRequest) {
  if (
    props.unavailable ||
    !props.acting ||
    request.accountRef !== props.acting.accountRef ||
    props.acting.status !== "active"
  )
    return "none";
  const agent = props.agents.find(
    (a) => a.agentId === request.agentId && a.accessStatus === "approved",
  );
  if (request.currentAccess && (!agent?.catalogActive || request.status !== "approved"))
    return "none";
  return clientPermittedAction(
    observedFromRequest(request, {
      accountStatus: props.acting?.status ?? "unknown",
      pageComplete: pageCanAct(props.page),
      resendAllowed:
        !agent && !!request.resendAfter && Date.parse(request.resendAfter) <= now.value,
      reopenAllowed: !agent && request.canReopen === true,
      ownerCurrent: true,
      responseLost: Object.values(props.attempts).some(
        (item) =>
          item.agentId === request.agentId &&
          (item.status === "unknown" || item.status === "pending"),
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
    <form class="request-card" @submit.prevent="submit">
      <h4>Solicitar acesso por ID</h4>
      <p v-if="acting">
        Conta solicitante <strong>{{ acting.displayName }}</strong>
      </p>
      <label
        >UUID do novo agente
        <input
          v-model="agentId"
          type="text"
          placeholder="00000000-0000-4000-8000-000000000000"
          autocomplete="off"
          maxlength="64"
          :disabled="busy"
          required
        />
      </label>
      <small v-if="normalizedId && !validId(normalizedId)">Informe um UUID válido.</small>
      <button type="submit" :disabled="!canRequest">Solicitar acesso</button>
    </form>
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>
    <RequestFilters
      v-model="filters"
      :page="page"
      :agents="agents"
      :matches="page?.items.length ?? 0"
      :total="page?.total ?? page?.items.length ?? 0"
      :disabled="busy"
      @apply="emit('apply')"
    />
    <p role="status" class="notice">
      {{ requestListMessage(listKind === "waiting" ? "waiting" : listKind) }}
    </p>
    <ul class="agent-list" aria-label="Solicitações da conta">
      <li v-for="request in page?.items" :key="request.requestId">
        <RequestCard
          :request="request"
          :action="actionFor(request)"
          :attempt="Object.values(attempts).find((item) => item.agentId === request.agentId)"
          :busy="busy"
          :owner="false"
          @follow="emit('follow')"
          @resend="emit('resend', request)"
          @reopen="emit('reopen', request)"
          @configure="emit('configure', request)"
          @check="emit('check', $event)"
        />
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
