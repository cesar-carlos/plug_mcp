<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { SessionAccount } from "./types";
import type { Link } from "./persona-grants";
const props = defineProps<{
  endpoint: string;
  accounts: readonly SessionAccount[];
  links: Link[];
  api: <T>(url: string, body?: unknown) => Promise<T>;
}>();
type Choice = { key: string; label: string; agentId: string; actionId: string };
type Receipt = { id: string; status: string; cancelRequested?: boolean };
const available = computed(() =>
  props.accounts.filter(
    (a) => a.status === "active" && props.links.some((l) => l.hubClientId === a.clientId),
  ),
);
const account = ref(""),
  key = ref(""),
  credential = ref(""),
  reference = ref(""),
  message = ref("");
type Review = { action: Choice; expiresAt: string; tokenId: string; oauth: boolean };
const review = ref<Review>(),
  reviewId = ref("");
const choices = ref<Choice[]>([]),
  pending = ref(false),
  receipt = ref<Receipt>(),
  confirmCancel = ref(false);
const selected = computed(() => choices.value.find((c) => c.key === key.value));
const labels: Record<string, string> = {
  prepared: "Aguardando sua confirmação",
  queued: "Na fila",
  running: "Em execução",
  succeeded: "Concluída",
  failed: "Falhou",
  cancelled: "Cancelada",
  killed: "Interrompida",
  timedOut: "Tempo esgotado",
  interrupted: "Interrompida",
  skipped: "Ignorada",
  unknown: "Desfecho incerto. Consulte o estado antes de iniciar outra ação.",
};
let generation = 0;
function clear() {
  generation++;
  review.value = undefined;
  reviewId.value = "";
  credential.value = "";
  reference.value = "";
  receipt.value = undefined;
  message.value = "";
  confirmCancel.value = false;
  pending.value = false;
}
function close() {
  clear();
  choices.value = [];
  key.value = "";
}
watch(key, clear, { flush: "sync" });
watch(
  [account, available, () => props.endpoint],
  () => {
    clear();
    key.value = "";
    choices.value = [];
  },
  { flush: "sync" },
);
async function request(step: "list" | "review" | "prepare" | "run" | "status" | "cancel") {
  if (pending.value || !account.value) return;
  const current = ++generation;
  const accountRef = account.value;
  pending.value = true;
  message.value = "";
  const secret = credential.value;
  credential.value = "";
  confirmCancel.value = false;
  const id = reference.value;
  if (step === "run" || step === "cancel")
    receipt.value = { id, status: "unknown", cancelRequested: step === "cancel" };
  try {
    if (step === "review") {
      const id = reviewId.value.trim();
      const data = await props.api<Review>(props.endpoint, { accountRef, step, review: id });
      if (current !== generation) return;
      choices.value = [data.action];
      key.value = data.action.key;
      review.value = data;
      reviewId.value = id;
      return;
    }
    if (step === "list") {
      const data = await props.api<{ actions: Choice[] }>(props.endpoint, { accountRef, step });
      if (current !== generation) return;
      choices.value = data.actions;
      if (!choices.value.length) message.value = "Nenhuma ação publicada para esta conta.";
      return;
    }
    const data = await props.api<Receipt>(props.endpoint, {
      accountRef,
      step,
      key: key.value,
      credential: secret,
      ...(review.value && (step === "prepare" || step === "run") ? { review: reviewId.value } : {}),
      ...(step === "prepare" ? {} : { id }),
      ...(["run", "cancel"].includes(step) ? { confirm: true } : {}),
    });
    if (current !== generation) return;
    reference.value = data.id;
    receipt.value = data;
  } catch {
    if (current === generation)
      message.value =
        "Sem confirmação. Verifique a conta e a credencial. Se houve envio, consulte a referência antes de prosseguir.";
  } finally {
    if (current === generation) pending.value = false;
  }
}
</script>
<template>
  <details v-if="available.length" @toggle="($event.target as HTMLDetailsElement).open || close()">
    <summary>Ações publicadas do agente</summary>
    <fieldset :disabled="pending">
      <label
        >Conta vinculada<select v-model="account">
          <option value="">Selecione uma conta</option>
          <option v-for="a in available" :key="a.accountRef" :value="a.accountRef">
            {{ a.displayName }} · {{ a.clientId }}
          </option>
        </select></label
      >
      <template v-if="account && !choices.length">
        <label>Referência recebida da IA<input v-model.trim="reviewId" autocomplete="off" /></label>
        <button type="button" :disabled="!reviewId" @click="request('review')">
          Conferir solicitação da IA
        </button>
      </template>
      <button v-if="!choices.length" type="button" :disabled="!account" @click="request('list')">
        Ver ações
      </button>
      <label v-else
        >Ação e agente<select v-model="key" :disabled="!!review">
          <option value="">Selecione uma ação</option>
          <option v-for="c in choices" :key="c.key" :value="c.key">
            {{ c.label }} · {{ c.agentId }} · {{ c.actionId }}
          </option>
        </select></label
      >
      <div v-if="review">
        <p>
          Solicitação de {{ review.oauth ? "OAuth" : "token" }} · {{ review.tokenId }} ·
          {{ reviewId }} · até {{ new Date(review.expiresAt).toLocaleTimeString("pt-BR") }}
        </p>
        <button
          type="button"
          @click="
            choices = [];
            key = '';
            clear();
          "
        >
          Fechar solicitação
        </button>
      </div>
      <template v-if="selected">
        <p>Use a credencial de ações do agente. Ela é descartada após cada solicitação.</p>
        <label
          >Credencial da ação<input v-model="credential" type="password" autocomplete="off"
        /></label>
        <template v-if="!receipt">
          <button type="button" :disabled="!credential || !!reference" @click="request('prepare')">
            Validar sem executar
          </button>
          <label v-if="!review"
            >Consultar uma ação anterior<input
              v-model.trim="reference"
              placeholder="Referência da solicitação"
          /></label>
        </template>
        <template v-else>
          <p role="status">
            {{ labels[receipt.status] }} · Referência <code>{{ receipt.id }}</code>
          </p>
          <p v-if="receipt.cancelRequested">
            Cancelamento solicitado. Consulte o estado para confirmar.
          </p>
          <template v-if="receipt.status === 'prepared'">
            <p>
              Confirme a execução de {{ selected.label }} no agente {{ selected.agentId }} em até
              cinco minutos. Guarde a referência antes de confirmar.
            </p>
            <button type="button" :disabled="!credential" @click="request('run')">
              Confirmar execução
            </button>
          </template>
          <template
            v-if="['queued', 'running'].includes(receipt.status) && !receipt.cancelRequested"
          >
            <button
              type="button"
              :disabled="!credential"
              @click="confirmCancel ? request('cancel') : (confirmCancel = true)"
            >
              {{ confirmCancel ? "Confirmar cancelamento" : "Solicitar cancelamento" }}
            </button>
          </template>
          <button
            type="button"
            class="secondary"
            @click="
              choices = [];
              key = '';
              clear();
            "
          >
            Fechar acompanhamento
          </button>
        </template>
        <button
          v-if="reference && receipt?.status !== 'prepared'"
          type="button"
          :disabled="!credential"
          @click="request('status')"
        >
          Consultar estado
        </button>
      </template>
    </fieldset>
    <p role="status">{{ pending ? "Aguarde…" : message }}</p>
  </details>
</template>
