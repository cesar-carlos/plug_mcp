<script setup lang="ts">
import type { PublicAccessReview } from "./types";
defineProps<{
  review: PublicAccessReview | null;
  busy: boolean;
  error: string;
  loggedManagement: boolean;
}>();
const emit = defineEmits<{
  approve: [];
  reject: [];
  login: [];
}>();
</script>
<template>
  <div class="login-view public-review-view">
    <div class="login-content public-review">
      <section aria-labelledby="public-review-title">
        <h2 id="public-review-title">Revisão de acesso recebida</h2>
        <p>
          Abrir este link não aprova nem recusa o pedido. A decisão exige confirmação humana na
          Gestão do servidor.
        </p>
        <p v-if="error" class="error area-error" role="alert" tabindex="-1">{{ error }}</p>
        <p v-if="!review && !error" class="notice">
          Informe o código do e-mail ou abra o link completo. Esta página não executa efeito ao
          carregar.
        </p>
        <template v-if="review">
          <p>
            Conta <strong>{{ review.accountName }}</strong> pede acesso ao agente
            <strong>{{ review.agentName }}</strong>.
          </p>
          <p v-if="review.deadlineAt">
            Prazo {{ new Date(review.deadlineAt).toLocaleString("pt-BR") }}.
          </p>
          <p class="field-help">Rodada {{ review.roundRef }} · revisão {{ review.revision }}.</p>
          <p v-if="!loggedManagement" class="notice">
            Entre como Gestão do servidor para decidir. Esta tela não copia o formulário de login.
          </p>
          <button v-if="!loggedManagement" type="button" :disabled="busy" @click="emit('login')">
            Entrar na Gestão do servidor
          </button>
          <div v-else class="request-actions">
            <button type="button" :disabled="busy" @click="emit('approve')">Aprovar</button>
            <button type="button" class="danger" :disabled="busy" @click="emit('reject')">
              Recusar
            </button>
          </div>
        </template>
      </section>
    </div>
  </div>
</template>
