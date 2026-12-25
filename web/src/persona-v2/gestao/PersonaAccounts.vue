<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { SessionAccount } from "./types";
import type { Persona } from "../model";
import type { Link } from "./persona-grants";
import ClientActions from "./ClientActions.vue";
import SourceContributions from "./SourceContributions.vue";
import PersonaGrants from "./PersonaGrants.vue";
const props = defineProps<{
  persona: Persona | undefined;
  accounts: readonly SessionAccount[];
  api: <T>(url: string, body?: unknown) => Promise<T>;
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
}>();
const links = ref<Link[]>([]);
const pending = ref<
  { kind: "add"; account: SessionAccount } | { kind: "remove"; link: Link } | null
>(null);
const refreshNeeded = ref(false);
const loading = ref(false);
const status = ref("");
const endpoint = computed(
  () => "/api/admin/personas/" + encodeURIComponent(props.persona?.id ?? "") + "/contas",
);
const available = computed(() =>
  props.accounts.filter(
    (item) =>
      item.status === "active" &&
      item.clientId &&
      !links.value.some((link) => link.hubClientId === item.clientId),
  ),
);
function label(id: string) {
  const account = props.accounts.find((item) => item.clientId === id);
  return account ? account.displayName + " · " + id : id;
}
let generation = 0;
async function read() {
  const current = ++generation;
  links.value = [];
  pending.value = null;
  refreshNeeded.value = true;
  if (!props.persona?.active) return;
  loading.value = true;
  try {
    const response = await props.api<{ contas: Link[] }>(endpoint.value);
    if (current !== generation) return;
    links.value = response.contas;
    refreshNeeded.value = false;
  } finally {
    if (current === generation) loading.value = false;
  }
}
watch(
  () => props.persona?.id,
  () => {
    status.value = "";
    void read().catch(() => {
      /* Falha de leitura mantém as ações bloqueadas. */
    });
  },
  { immediate: true },
);
watch(
  () => props.accounts,
  () => {
    pending.value = null;
  },
);
async function confirm() {
  const selected = pending.value;
  if (!selected || !props.persona?.active || props.busy || loading.value || refreshNeeded.value)
    return;
  if (
    selected.kind === "add" &&
    !available.value.some(
      (account) =>
        account.accountRef === selected.account.accountRef &&
        account.clientId === selected.account.clientId,
    )
  )
    return;
  const current = generation;
  pending.value = null;
  refreshNeeded.value = true;
  links.value = [];
  status.value = "";
  await props.run(async () => {
    if (selected.kind === "add") {
      await props.api(endpoint.value, {
        accountRef: selected.account.accountRef,
        attemptId: window.crypto.randomUUID(),
      });
    } else {
      await props.api(
        endpoint.value + "/" + encodeURIComponent(selected.link.id) + "/desvincular",
        { expectedVersion: selected.link.version },
      );
    }
    if (generation !== current) return;
    await read();
    if (generation === current + 1)
      status.value =
        selected.kind === "add" ? "Conta vinculada à persona." : "Conta desvinculada da persona.";
  });
}
</script>
<template>
  <SourceContributions :accounts="accounts" :api="api" :run="run" :busy="busy" />
  <section class="gestao-workspace" aria-labelledby="persona-accounts-title">
    <h3 id="persona-accounts-title">Contas da persona</h3>
    <p v-if="!persona?.active">Selecione uma persona ativa acima para gerenciar seus vínculos.</p>
    <template v-else>
      <p>
        O vínculo com <strong>{{ persona.name }}</strong> não libera consultas, ferramentas ou
        acesso a dados para a IA.
      </p>
      <button
        class="secondary"
        type="button"
        :disabled="busy || loading"
        @click="
          status = '';
          run(read);
        "
      >
        Atualizar vínculos
      </button>
      <p v-if="status" role="status">{{ status }}</p>
      <p v-if="loading" role="status">Carregando vínculos…</p>
      <p v-else-if="refreshNeeded" class="notice" role="status">
        Não foi possível confirmar o estado. Atualize os vínculos antes de continuar.
      </p>
      <div v-else-if="pending" class="access-card">
        <p v-if="pending.kind === 'add'">
          Vincular {{ pending.account.displayName }} ({{ pending.account.clientId }}) a
          {{ persona.name }}?
        </p>
        <p v-else>
          Desvincular {{ label(pending.link.hubClientId) }} de {{ persona.name }}? As permissões que
          dependem deste vínculo perdem o acesso.
        </p>
        <div class="access-actions">
          <button type="button" :disabled="busy" class="secondary" @click="pending = null">
            Cancelar
          </button>
          <button
            type="button"
            :class="{ danger: pending.kind === 'remove' }"
            :disabled="busy"
            @click="confirm"
          >
            {{ pending.kind === "add" ? "Confirmar vínculo" : "Confirmar desvinculação" }}
          </button>
        </div>
      </div>
      <template v-else>
        <h4>Vinculadas</h4>
        <p v-if="!links.length">Nenhuma conta vinculada a esta persona.</p>
        <ul class="account-list">
          <li v-for="link in links" :key="link.id" class="account-card">
            <strong>{{ label(link.hubClientId) }}</strong>
            <button
              type="button"
              class="secondary"
              :disabled="busy"
              @click="pending = { kind: 'remove', link }"
            >
              Desvincular
            </button>
          </li>
        </ul>
        <h4 v-if="available.length">Disponíveis nesta sessão</h4>
        <ul class="account-list">
          <li v-for="account in available" :key="account.accountRef" class="account-card">
            <strong>{{ account.displayName }}</strong>
            <span>{{ account.clientId }}</span>
            <button type="button" :disabled="busy" @click="pending = { kind: 'add', account }">
              Vincular {{ account.displayName }}
            </button>
          </li>
        </ul>
        <ClientActions
          v-if="links.length"
          :endpoint="endpoint + '/acoes'"
          :accounts="accounts"
          :links="links"
          :api="api"
        />
        <PersonaGrants
          v-if="links.length"
          :endpoint="endpoint + '/permissoes'"
          :links="links"
          :accounts="accounts"
          :label="label"
          :api="api"
          :run="run"
          :busy="busy"
        />
      </template>
    </template>
  </section>
</template>
