<script setup lang="ts">
import { computed } from "vue";
import { matchesOwnerReview, type OwnerReview } from "./owner-review";
import RequestCard from "./RequestCard.vue";
import RequestFilters from "./RequestFilters.vue";
import {
  ownerPermittedAction,
  observedFromRequest,
  pageIsComplete,
  pageCanAct,
  requestListMessage,
} from "./next-action";
import type {
  AccessAttempt,
  AccessRequest,
  AgentSummary,
  RequestFilters as Filters,
  RequestPage,
} from "./types";
const filters = defineModel<Filters>({ required: true });
const props = defineProps<{
  page: RequestPage | null;
  listKind: "waiting" | "incomplete" | "empty" | "filtered" | "ready";
  attempts: Record<string, AccessAttempt>;
  busy: boolean;
  unavailable: string;
  review?: OwnerReview | null;
  prepareDecision?: boolean;
}>();
const emit = defineEmits<{
  apply: [];
  closeReview: [];
  approve: [request: AccessRequest];
  reject: [request: AccessRequest];
  check: [attemptId: string];
}>();
const inboxAgents: AgentSummary[] = [];
const visible = computed(() => {
  const link = props.review;
  const items = props.page?.items ?? [];
  if (!link) return items;
  if (!props.prepareDecision || !pageIsComplete(props.page)) return [];
  const matching = items.filter((item) => matchesOwnerReview(item, link));
  return matching.length === 1 ? matching : [];
});
function actionFor(request: AccessRequest) {
  return ownerPermittedAction(
    observedFromRequest(request, {
      accountStatus: "active",
      pageComplete: pageCanAct(props.page),
      resendAllowed: false,
      reopenAllowed: false,
      ownerCurrent: true,
      responseLost: Object.values(props.attempts).some(
        (item) => item.requestId === request.requestId && item.status === "unknown",
      ),
    }),
  );
}
</script>
<template>
  <section class="gestao-workspace" aria-labelledby="inbox-title">
    <h3 id="inbox-title">Solicitações recebidas</h3>
    <p>
      Caixa autenticada do proprietário do agente. Distinta dos links de e-mail, que apenas abrem a
      revisão sem efeito.
    </p>
    <p v-if="unavailable" class="notice" role="status">{{ unavailable }}</p>
    <section v-if="review" class="notice" aria-label="Revisão preparada pela IA">
      <h4>Revisão preparada pela IA</h4>
      <p v-if="review.kind === 'sent'" role="status">
        Confira o resultado na caixa de solicitações antes de qualquer nova ação.
      </p>
      <p v-else-if="review.kind === 'invalid' || !prepareDecision" role="alert">
        Este link de revisão não está disponível.
      </p>
      <p v-else-if="!page" role="status">Conferindo a solicitação…</p>
      <p v-else-if="!visible.length" role="alert">
        Pedido indisponível ou alterado. Solicite uma nova revisão.
      </p>
      <p v-else>
        Confira a conta, o agente e a revisão {{ review.expectedRevision }}. Nenhuma decisão foi
        tomada.
      </p>
      <button type="button" class="secondary" :disabled="busy" @click="emit('closeReview')">
        Voltar à caixa de solicitações
      </button>
    </section>
    <RequestFilters
      v-if="!review"
      v-model="filters"
      :agents="inboxAgents"
      :page="page"
      :matches="page?.items.length ?? 0"
      :total="page?.total ?? page?.items.length ?? 0"
      :disabled="busy"
      @apply="emit('apply')"
    />
    <p v-if="!review" role="status" class="notice">
      {{ requestListMessage(listKind === "waiting" ? "waiting" : listKind) }}
    </p>
    <ul class="inbox-list" aria-label="Pedidos recebidos">
      <li v-for="request in visible" :key="request.requestId">
        <RequestCard
          :request="request"
          :action="actionFor(request)"
          :attempt="Object.values(attempts).find((item) => item.requestId === request.requestId)"
          :busy="busy"
          :owner="true"
          @approve="emit('approve', request)"
          @reject="emit('reject', request)"
          @check="emit('check', $event)"
        />
      </li>
    </ul>
  </section>
</template>
