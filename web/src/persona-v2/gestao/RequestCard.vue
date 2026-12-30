<script setup lang="ts">
import CopyableId from "./CopyableId.vue";
import { statusLabel } from "./next-action";
import type {
  AccessAttempt,
  AccessRequest,
  ClientPermittedAction,
  OwnerPermittedAction,
} from "./types";
defineProps<{
  request: AccessRequest;
  action: ClientPermittedAction | OwnerPermittedAction;
  attempt: AccessAttempt | undefined;
  busy: boolean;
  owner: boolean;
}>();
const emit = defineEmits<{
  request: [];
  follow: [];
  resend: [];
  reopen: [];
  configure: [];
  check: [attemptId: string];
  approve: [];
  reject: [];
}>();
const actionLabel: Record<ClientPermittedAction | OwnerPermittedAction, string> = {
  resolve_account: "Resolver cadastro da conta",
  request: "Solicitar acesso",
  follow: "Acompanhar",
  resend_notice: "Reenviar aviso",
  configure_source: "Abrir cadastro da base",
  reopen: "Reabrir pedido",
  stop: "Interromper",
  check_attempt: "Conferir resultado",
  approve: "Aprovar",
  reject: "Recusar",
  none: "",
};
</script>
<template>
  <article class="request-card">
    <header>
      <h3>{{ request.agentName }}</h3>
      <p>
        Conta solicitante: <strong>{{ request.accountName }}</strong>
      </p>
      <p>
        Situação: <span>{{ statusLabel(request.status) }}</span>
        <template v-if="request.deadlineAt">
          · Prazo {{ new Date(request.deadlineAt).toLocaleString("pt-BR") }}
        </template>
      </p>
      <CopyableId :value="request.requestId" label="Identificador do pedido" />
    </header>
    <p
      v-if="
        !owner &&
        request.status === 'pending' &&
        request.resendAfter &&
        action === 'follow' &&
        Number.isFinite(Date.parse(request.resendAfter))
      "
    >
      Reenvio disponível a partir de {{ new Date(request.resendAfter).toLocaleString("pt-BR") }}.
    </p>
    <p v-if="request.outcome === 'debounced'" class="notice">
      O aviso permanece em espera. A pendência atual foi conservada sem novo envio.
    </p>
    <p v-if="!owner && request.status === 'approved' && !request.currentAccess" class="notice">
      O pedido foi aprovado. É preciso confirmar o vínculo atual para cadastrar a base.
    </p>
    <p v-if="request.outcome === 'forbidden_isolated'" class="error">
      A leitura deste item foi recusada. Não deduza revogação nem reabra o pedido.
    </p>
    <p v-if="attempt?.status === 'unknown' || attempt?.status === 'pending'" class="notice">
      Resultado ainda incerto. Use Conferir resultado. Não reenvie automaticamente.
    </p>
    <div class="request-actions">
      <button v-if="action === 'request'" type="button" :disabled="busy" @click="emit('request')">
        {{ actionLabel.request }}
      </button>
      <button
        v-else-if="action === 'follow'"
        type="button"
        class="secondary"
        :disabled="busy"
        @click="emit('follow')"
      >
        {{ actionLabel.follow }}
      </button>
      <button
        v-else-if="action === 'resend_notice'"
        type="button"
        :disabled="busy"
        @click="emit('resend')"
      >
        {{ actionLabel.resend_notice }}
      </button>
      <button
        v-else-if="action === 'reopen'"
        type="button"
        :disabled="busy"
        @click="emit('reopen')"
      >
        {{ actionLabel.reopen }}
      </button>
      <button
        v-else-if="action === 'configure_source'"
        type="button"
        :disabled="busy"
        @click="emit('configure')"
      >
        {{ actionLabel.configure_source }}
      </button>
      <template v-else-if="owner && action === 'approve'">
        <button type="button" :disabled="busy" @click="emit('approve')">Aprovar</button>
        <button type="button" class="danger" :disabled="busy" @click="emit('reject')">
          Recusar
        </button>
      </template>
      <button
        v-if="attempt && (action === 'check_attempt' || attempt.status !== 'confirmed')"
        type="button"
        class="secondary"
        :disabled="busy"
        @click="emit('check', attempt.attemptId)"
      >
        Conferir resultado
      </button>
    </div>
  </article>
</template>
