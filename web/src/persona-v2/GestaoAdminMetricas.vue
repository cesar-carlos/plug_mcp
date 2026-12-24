<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import type { Services } from "./gestao/services";
import { globalLabels } from "./owner-token-reduction";
const props = defineProps<{ services: Services; ai: boolean }>();
const counters = ref<Awaited<ReturnType<Services["metrics"]>>>();
const rows = ref<Awaited<ReturnType<Services["globalAgents"]>>>();
const preview = ref<Awaited<ReturnType<Services["globalPreview"]>>>();
const user = ref(""),
  search = ref(""),
  status = ref(""),
  review = ref(""),
  message = ref(""),
  secret = ref(""),
  name = ref(""),
  expiry = ref("");
const selected = ref<string[]>([]),
  actions = ref<string[]>([]);
const busy = ref(false);
let generation = 0;
onBeforeUnmount(() => {
  generation++;
  secret.value = "";
});
watch(
  () => props.services,
  () => {
    generation++;
    busy.value = false;
    rows.value = preview.value = counters.value = undefined;
    user.value =
      search.value =
      status.value =
      review.value =
      message.value =
      secret.value =
      name.value =
      expiry.value =
        "";
    selected.value = [];
    actions.value = [];
  },
);
async function run<T>(request: () => Promise<T>, done: (data: T) => void, write = false) {
  if (busy.value) return;
  const current = generation;
  busy.value = true;
  message.value = "";
  preview.value = undefined;
  secret.value = "";
  try {
    const data = await request();
    if (generation === current) done(data);
  } catch {
    if (generation === current)
      message.value = write
        ? "Resultado incerto. Confira o estado atual antes de outra tentativa."
        : "Consulta indisponível. Confira os dados, o acesso e o estado atual.";
  } finally {
    if (generation === current) busy.value = false;
  }
}
function list(page = 1) {
  rows.value = undefined;
  return run(
    () => props.services.globalAgents(page, user.value, search.value, status.value),
    (data) => (rows.value = data),
  );
}
function prepare(body: Parameters<Services["globalPreview"]>[0]) {
  review.value = "";
  return run(
    () => props.services.globalPreview(body),
    (data) => (preview.value = data),
  );
}
function confirmChange() {
  const ticket = preview.value?.ticket;
  if (ticket)
    return run(
      () => props.services.globalConfirm(ticket),
      () => {
        rows.value = undefined;
        message.value = "Alteração confirmada. Consulte a lista para ver o estado atual.";
      },
      true,
    );
}
function exportMetrics() {
  return run(
    () => props.services.metricsFile(),
    (file) => {
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "metricas-hub.txt";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  );
}
function issue() {
  return run(
    () =>
      props.services.globalToken(
        name.value,
        actions.value,
        selected.value,
        new Date(expiry.value).toISOString(),
      ),
    (data) => {
      secret.value = data.bearer;
      selected.value = [];
      actions.value = [];
      name.value = expiry.value = "";
    },
    true,
  );
}
</script>
<template>
  <section class="access-card">
    <h4>Administração global</h4>
    <p>
      O catálogo inclui agentes de outros proprietários. Para filtrar por responsável ou alterar uma
      conta, informe o ID do usuário.
    </p>
    <fieldset :disabled="busy">
      <label
        >ID do usuário<input
          v-model.trim="user"
          placeholder="UUID do usuário"
          @input="
            rows = undefined;
            preview = undefined;
          "
      /></label>
      <div v-if="user" class="actions">
        <button type="button" @click="prepare({ userId: user, status: 'blocked' })">
          Revisar bloqueio
        </button>
        <button type="button" @click="prepare({ userId: user, status: 'active' })">
          Revisar reativação
        </button>
      </div>
      <p v-if="user">Só é possível reativar uma conta comprovadamente ativa antes do bloqueio.</p>
      <template v-else>
        <label
          >Buscar no catálogo global<input
            v-model.trim="search"
            maxlength="120"
            @input="rows = undefined"
        /></label>
        <label
          >Situação<select v-model="status" @change="rows = undefined">
            <option value="">Todas</option>
            <option value="active">Ativos</option>
            <option value="inactive">Inativos</option>
          </select></label
        >
      </template>
      <button type="button" @click="list()">
        {{ user ? "Listar agentes do usuário" : "Consultar catálogo global" }}
      </button>
      <template v-if="rows">
        <p>{{ rows.total }} agentes · Página {{ rows.page }}</p>
        <article v-for="row in rows.agents" :key="row.agentId" class="access-card">
          <label
            ><input v-if="ai" v-model="selected" type="checkbox" :value="row.agentId" />
            {{ row.name }} · {{ row.status === "active" ? "Ativo" : "Inativo" }} ·
            {{ row.agentId }}</label
          >
          <button
            v-if="row.status === 'active'"
            type="button"
            @click="prepare({ agentId: row.agentId })"
          >
            Revisar desativação
          </button>
        </article>
        <button type="button" :disabled="rows.page === 1" @click="list(rows.page - 1)">
          Anterior
        </button>
        <button type="button" :disabled="rows.page * 20 >= rows.total" @click="list(rows.page + 1)">
          Próxima
        </button>
      </template>
      <template v-if="ai"
        ><details>
          <summary>Conexão global de IA · {{ selected.length }} agentes selecionados</summary>
          <p>
            Selecione até 100 agentes no catálogo. Status de usuários e métricas abrangem toda a
            instância. A IA só prepara alterações, que exigem sua confirmação.
          </p>
          <ul>
            <li v-for="id in selected" :key="id">
              {{ id }}
              <button type="button" @click="selected = selected.filter((v) => v !== id)">
                Remover
              </button>
            </li>
          </ul>
          <label>Nome da conexão<input v-model.trim="name" maxlength="200" /></label>
          <label>Validade local<input v-model="expiry" type="datetime-local" /></label>
          <label v-for="(label, key) in globalLabels" :key="key"
            ><input v-model="actions" type="checkbox" :value="key" />{{ label }}</label
          >
          <button
            type="button"
            :disabled="
              !selected.length || selected.length > 100 || !actions.length || !name || !expiry
            "
            @click="issue"
          >
            Emitir token global
          </button>
          <div v-if="secret">
            <label
              >Copie agora para configurar a conexão. Não envie o token no chat.<input
                readonly
                :value="secret"
                autocomplete="off" /></label
            ><button type="button" @click="secret = ''">Ocultar</button>
          </div>
        </details>
        <label
          >Código de revisão gerado pela IA<input
            v-model.trim="review"
            maxlength="4096"
            autocomplete="off"
        /></label>
        <button type="button" :disabled="!review" @click="prepare({ review })">
          Revisar proposta da IA
        </button>
      </template>
      <article v-if="preview" class="access-card" role="alert">
        <p v-if="'agentId' in preview.change">
          Desativar {{ preview.impact.name }} ({{ preview.change.agentId }}) interrompe o acesso. Os
          {{ preview.impact.links }} vínculos serão preservados.
        </p>
        <p v-else>
          {{
            preview.change.status === "blocked" ? "Bloquear o acesso de" : "Restaurar o acesso de"
          }}
          {{ preview.change.userId }} ({{ preview.impact.role }}). Estado atual ·
          {{ preview.impact.status }}.
        </p>
        <p>Confirme até {{ new Date(preview.expiresAt).toLocaleTimeString() }}.</p>
        <button type="button" @click="preview = undefined">Cancelar</button>
        <button type="button" @click="confirmChange">Confirmar alteração global</button>
      </article>
      <details>
        <summary>Diagnóstico da instância</summary>
        <button
          type="button"
          @click="
            counters = undefined;
            run(
              () => props.services.metrics(),
              (data) => (counters = data),
            );
          "
        >
          Atualizar métricas
        </button>
        <p v-if="counters">
          Bloqueios de login · {{ counters.loginBlockedTotal }}. Renovação ·
          {{ counters.refreshBlockedTotal }}. Socket · {{ counters.socketBlockedTotal }}. Alterações
          de status · {{ counters.adminUserStatusSetTotal }}.
        </p>
        <button type="button" @click="exportMetrics">Baixar métricas completas (.txt)</button>
      </details>
    </fieldset>
    <p role="status">{{ busy ? "Aguarde…" : message }}</p>
  </section>
</template>
<style scoped>
fieldset {
  display: grid;
  gap: 1rem;
  min-width: 0;
  border: 0;
  padding: 0;
}
label,
details[open] {
  display: grid;
  gap: 0.5rem;
  overflow-wrap: anywhere;
}
label:has(input[type="checkbox"]) {
  display: flex;
  align-items: center;
}
input[type="checkbox"] {
  width: auto;
}

button {
  justify-self: start;
}
</style>
