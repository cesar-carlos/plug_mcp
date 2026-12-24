<script setup lang="ts">
import CopyableId from "./CopyableId.vue";
import type { SessionAccount } from "./types";
defineProps<{
  accounts: readonly SessionAccount[];
  actingAccountRef: string;
  ownerName: string;
  unavailable: string;
  busy: boolean;
}>();
const email = defineModel<string>("email", { required: true });
const password = defineModel<string>("password", { required: true });
const emit = defineEmits<{
  switch: [accountRef: string];
  authenticate: [];
}>();
</script>
<template>
  <section class="gestao-workspace" aria-labelledby="accounts-title">
    <h3 id="accounts-title">Minhas contas</h3>
    <p>
      Cada conta adicional autentica o próprio titular. Nenhuma substitui o responsável
      {{ ownerName || "desta sessão" }}.
    </p>
    <p v-if="unavailable" class="notice" role="status">{{ unavailable }}</p>
    <ul v-else class="account-list" aria-label="Contas desta sessão">
      <li v-if="!accounts.length" class="empty-context">
        A sessão Client está ativa. A listagem de contas ainda não foi confirmada pelo serviço de
        gestão.
      </li>
      <li v-for="account in accounts" :key="account.accountRef">
        <article
          class="account-card"
          :aria-current="account.accountRef === actingAccountRef ? 'true' : undefined"
        >
          <strong>{{ account.displayName }}</strong>
          <span>{{ account.role === "owner" ? "Responsável" : "Conta adicional" }}</span>
          <CopyableId :value="account.accountRef" label="Referência da conta" />
          <button
            type="button"
            :disabled="busy || account.accountRef === actingAccountRef"
            @click="emit('switch', account.accountRef)"
          >
            Usar {{ account.displayName }}
          </button>
        </article>
      </li>
    </ul>
    <form class="additional-account-form" @submit.prevent="emit('authenticate')">
      <h4>Autenticar outra conta</h4>
      <p class="field-help">
        Informe a conta Client adicional. A senha não permanece na tela nem na conversa.
      </p>
      <label
        >E-mail da conta adicional<input
          v-model="email"
          type="email"
          autocomplete="username"
          data-error-field="accounts:email"
          :disabled="busy"
      /></label>
      <label
        >Senha da conta adicional<input
          v-model="password"
          type="password"
          autocomplete="current-password"
          data-error-field="accounts:password"
          :disabled="busy"
      /></label>
      <button :disabled="busy || !email || !password">Autenticar conta</button>
    </form>
  </section>
</template>
