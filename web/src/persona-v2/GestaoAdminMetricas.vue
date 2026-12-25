<script setup lang="ts">
import { computed, nextTick, ref, watch, onBeforeUnmount } from "vue";
import type { Services } from "./gestao/services";
import GlobalDirectory from "./gestao/GlobalDirectory.vue";
import GlobalReview from "./gestao/GlobalReview.vue";
import {
  directoryReads,
  globalLabels,
  hasDirectoryAccess,
  validOwnerActions,
} from "./owner-token-reduction";
const props = defineProps<{ services: Services; ai: boolean; prepareDirectory: boolean }>();
const directoryVersion = ref(0);
const userInput = ref<HTMLInputElement>();
const availableActions = computed(() =>
  Object.entries(globalLabels).filter(([key]) => props.prepareDirectory || !directoryReads[key]),
);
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
async function lookup(id: string) {
  user.value = id;
  await list();
  await nextTick();
  userInput.value?.focus();
}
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
  const current = preview.value;
  if (!current || busy.value) return;
  if (!(Date.parse(current.expiresAt) > Date.now())) return expire();
  directoryVersion.value++;
  rows.value = undefined;
  return run(
    () => props.services.globalConfirm(current.ticket),
    () => {
      rows.value = undefined;
      message.value = "Alteração confirmada. Consulte a lista para ver o estado atual.";
    },
    true,
  );
}
function expire() {
  preview.value = undefined;
  message.value = "O prazo de confirmação terminou. Consulte o estado atual e revise novamente.";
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
  if (
    !validOwnerActions(actions.value) ||
    actions.value.some((key) => !availableActions.value.some(([id]) => key === id))
  )
    return;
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
    <p v-if="message || busy" role="status" class="notice">{{ busy ? "Aguarde…" : message }}</p>
    <GlobalReview
      v-if="preview"
      :preview="preview"
      @cancel="preview = undefined"
      @expire="expire"
      @confirm="confirmChange"
    />
    <fieldset :disabled="busy">
      <GlobalDirectory
        :key="directoryVersion"
        v-model:selected="selected"
        :services="services"
        :ai="ai"
        @prepare="prepare"
        @lookup="lookup"
      />
    </fieldset>
    <h5>Catálogo e acesso de usuários</h5>
    <p>
      O catálogo inclui agentes de outros proprietários. Para filtrar por responsável ou alterar uma
      conta, informe o ID do usuário.
    </p>
    <fieldset :disabled="busy">
      <label
        >ID do usuário<input
          ref="userInput"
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
            ><input
              v-if="ai"
              v-model="selected"
              type="checkbox"
              :value="row.agentId"
              :disabled="selected.length >= 100 && !selected.includes(row.agentId)"
            />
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
            Selecione de 1 a 100 agentes no catálogo ou no diretório. As permissões para contas,
            métricas e dispositivos abrangem a instância. A IA só prepara alterações, que exigem sua
            confirmação.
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
          <label v-for="[key, label] in availableActions" :key="key"
            ><input
              v-model="actions"
              type="checkbox"
              :value="key"
              :disabled="
                !!directoryReads[key] &&
                !actions.includes(directoryReads[key]) &&
                !actions.includes(key)
              "
            />{{ label }}</label
          >
          <p v-if="!validOwnerActions(actions)" role="status" class="notice">
            Mantenha a consulta de diretório ou de dispositivos correspondente ou remova a
            preparação.
          </p>
          <p v-else-if="prepareDirectory" class="field-help">
            Para preparar alterações em cadastros ou agentes, autorize a consulta ao diretório. Para
            revogações, autorize a consulta às inscrições.
          </p>
          <p v-if="hasDirectoryAccess(actions) || secret" class="field-help">
            Para usar o diretório, a auditoria ou os dispositivos pela IA, abra Tokens e conexões →
            Tokens cadastrados e autorize o token nesta sessão.
          </p>
          <button
            type="button"
            :disabled="
              !selected.length ||
              selected.length > 100 ||
              !actions.length ||
              !validOwnerActions(actions) ||
              !name ||
              !expiry ||
              !(Date.parse(expiry) > Date.now())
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
