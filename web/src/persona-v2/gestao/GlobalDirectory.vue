<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { validId, type Services } from "./services";
import type { DirectoryKind, DirectoryPage, DirectoryRow, GlobalChange } from "./global-directory";

const props = defineProps<{ services: Services; ai: boolean; resultVersion: number }>();
const emit = defineEmits<{ prepare: [change: GlobalChange]; lookup: [userId: string] }>();
const selected = defineModel<string[]>("selected", { required: true });
const sections: Record<DirectoryKind, { title: string; filter: string }> = {
  registrations: { title: "Cadastros pendentes", filter: "E-mail ou ID do usuário" },
  users: { title: "Usuários", filter: "E-mail ou ID do usuário" },
  clients: { title: "Clientes", filter: "Nome, e-mail ou ID do cliente" },
  agents: { title: "Agentes e transferências", filter: "Nome ou ID do agente" },
  devices: { title: "Notificações nos dispositivos", filter: "ID da instalação ou do cliente" },
  audit: { title: "Auditoria", filter: "Tipo de evento ou ID exato do autor, agente ou pedido" },
};
const states: Record<string, string> = {
  active: "Ativo",
  inactive: "Inativo",
  blocked: "Bloqueado",
  rejected: "Recusado",
  pending: "Pendente",
  subscribed: "Inscrito",
  admin: "Administrador",
  user: "Usuário",
  client: "Cliente",
  system: "Sistema",
  agent: "Agente",
};
const kind = ref<DirectoryKind>("registrations"),
  search = ref(""),
  ownersQuery = ref("");
const transfer = ref<DirectoryRow>(),
  result = ref<DirectoryPage>(),
  candidates = ref<DirectoryPage>();
const busy = ref(false),
  problem = ref("");
const statusLine = ref<HTMLParagraphElement>();
const ownerStatus = ref<HTMLParagraphElement>();
let version = 0;
function resetTransfer() {
  transfer.value = undefined;
  candidates.value = undefined;
  ownersQuery.value = "";
}
function clear() {
  version++;
  result.value = undefined;
  busy.value = false;
  problem.value = "";
  resetTransfer();
}
watch(() => props.resultVersion, clear);
watch(
  () => props.services,
  () => {
    clear();
    search.value = "";
    kind.value = "registrations";
  },
);
onBeforeUnmount(() => {
  version++;
});
async function load(page = 1, owners = false) {
  if (busy.value) return;
  if (owners) candidates.value = undefined;
  else clear();
  if (kind.value === "devices" && search.value && !validId(search.value)) {
    problem.value =
      "Informe o ID completo da instalação ou do cliente (UUID) ou deixe a busca em branco.";
    await nextTick();
    statusLine.value?.focus();
    return;
  }
  const generation = version;
  busy.value = true;
  problem.value = "";
  try {
    const data = await props.services.globalDirectory(
      owners ? "users" : kind.value,
      page,
      owners ? ownersQuery.value : search.value,
    );
    if (version !== generation) return;
    if (owners) candidates.value = data;
    else result.value = data;
  } catch {
    if (version === generation)
      problem.value = "Consulta indisponível. Confira o acesso e tente atualizar a lista.";
  } finally {
    if (version === generation) {
      busy.value = false;
      await nextTick();
      if (version === generation) {
        (owners && !problem.value ? ownerStatus : statusLine).value?.focus();
      }
    }
  }
}
function openTransfer(row: DirectoryRow) {
  resetTransfer();
  transfer.value = row;
}
</script>
<template>
  <fieldset class="directory" :disabled="busy">
    <legend>Diretório e atividade</legend>
    <form class="filters" @submit.prevent="load()">
      <label
        >Consultar
        <select
          v-model="kind"
          @change="
            search = '';
            clear();
          "
        >
          <option v-for="(section, key) in sections" :key="key" :value="key">
            {{ section.title }}
          </option>
        </select>
      </label>
      <label
        >{{ sections[kind].filter }}
        <input
          v-model.trim="search"
          type="search"
          :maxlength="kind === 'audit' ? 120 : 100"
          autocomplete="off"
          placeholder="Todos"
          @input="clear"
        />
      </label>
      <button type="submit">Buscar registros</button>
    </form>
    <p v-if="problem" ref="statusLine" tabindex="-1" role="alert">{{ problem }}</p>
    <p v-else ref="statusLine" tabindex="-1" role="status" class="field-help">
      <template v-if="busy">Consultando…</template>
      <template v-else-if="result">{{
        result.total
          ? result.total +
            (result.total === 1 ? " registro · Página " : " registros · Página ") +
            result.page +
            " de " +
            Math.ceil(result.total / 20)
          : "Nenhum registro encontrado."
      }}</template>
      <template v-else
        >Escolha o que consultar. Deixe a busca em branco para ver todos os registros.</template
      >
    </p>
    <article v-for="row in result?.items" :key="row.id" class="entry">
      <div class="summary">
        <strong>{{ kind === "devices" ? "Instalação " + row.id : row.label }}</strong>
        <span>{{ states[row.status] ?? row.status }}</span>
      </div>
      <p v-if="kind !== 'devices'" class="field-help">
        {{
          kind === "clients"
            ? "ID do cliente"
            : kind === "agents"
              ? "ID do agente"
              : kind === "audit"
                ? "ID do evento"
                : "ID do usuário"
        }}
        · {{ row.id }}
      </p>
      <p v-if="row.ownerId">
        {{ kind === "audit" ? "Autor" : kind === "devices" ? "Cliente" : "Titular" }} ·
        {{ row.ownerId }}
      </p>
      <p v-if="row.agentId">Agente · {{ row.agentId }}</p>
      <p v-if="kind === 'devices' || kind === 'audit'">
        {{ kind === "devices" ? "Inscrição atualizada" : "Evento registrado" }} em
        {{ new Date(row.revision).toLocaleString("pt-BR") }}
      </p>
      <div v-if="kind === 'registrations' && row.status === 'pending'" class="access-actions">
        <button
          type="button"
          @click="
            emit('prepare', {
              kind: 'registration',
              userId: row.id,
              decision: 'approve',
              revision: row.revision,
            })
          "
        >
          Revisar aprovação
        </button>
        <button
          type="button"
          class="secondary destructive"
          @click="
            emit('prepare', {
              kind: 'registration',
              userId: row.id,
              decision: 'reject',
              revision: row.revision,
            })
          "
        >
          Revisar recusa
        </button>
      </div>
      <button
        v-if="kind === 'users'"
        type="button"
        class="secondary"
        @click="emit('lookup', row.id)"
      >
        Ver agentes e acesso do usuário
      </button>
      <button
        v-if="kind === 'devices' && row.ownerId && row.status === 'subscribed'"
        type="button"
        class="secondary destructive"
        @click="
          emit('prepare', {
            kind: 'revokeDevice',
            installationId: row.id,
            clientId: row.ownerId,
            revision: row.revision,
          })
        "
      >
        Revisar revogação de notificações
      </button>
      <template v-if="kind === 'agents'">
        <label v-if="ai" class="select-agent"
          ><input
            v-model="selected"
            type="checkbox"
            :value="row.id"
            :disabled="selected.length >= 100 && !selected.includes(row.id)"
          />Incluir na conexão de IA<span class="sr-only">
            · {{ row.label }} · {{ row.id }}</span
          ></label
        >
        <button
          v-if="row.status === 'active'"
          type="button"
          class="secondary destructive"
          @click="emit('prepare', { agentId: row.id })"
        >
          Revisar desativação
        </button>
        <template v-else-if="row.status === 'inactive' && row.ownerId">
          <p class="field-help">
            O agente deve estar desconectado. Para reativá-lo, o titular deve estar ativo.
          </p>
          <div class="access-actions">
            <button
              type="button"
              class="secondary"
              @click="
                emit('prepare', { kind: 'reactivate', agentId: row.id, revision: row.revision })
              "
            >
              Revisar reativação do agente
            </button>
            <button
              type="button"
              class="secondary"
              :aria-expanded="transfer?.id === row.id"
              @click="transfer?.id === row.id ? resetTransfer() : openTransfer(row)"
            >
              {{ transfer?.id === row.id ? "Cancelar transferência" : "Transferir agente" }}
            </button>
          </div>
          <template v-if="transfer?.id === row.id">
            <p>
              Escolha outro usuário ativo. O agente precisa estar desconectado para a transferência.
            </p>
            <form class="filters" @submit.prevent="load(1, true)">
              <label
                >E-mail ou ID do novo titular<input
                  v-model.trim="ownersQuery"
                  type="search"
                  maxlength="100"
                  autocomplete="off"
                  required
                  @input="candidates = undefined"
              /></label>
              <button type="submit" :disabled="!ownersQuery">Buscar titular</button>
            </form>
            <template v-if="candidates">
              <p ref="ownerStatus" tabindex="-1" role="status">
                {{
                  candidates.items.some((c) => c.status === "active" && c.id !== row.ownerId)
                    ? "Confira o e-mail e o ID do novo titular antes de revisar."
                    : "Nenhum outro titular ativo nesta página."
                }}
              </p>
              <template v-for="person in candidates.items" :key="person.id">
                <div v-if="person.status === 'active' && person.id !== row.ownerId" class="entry">
                  <strong>{{ person.label }}</strong><span>{{ person.id }}</span>
                  <button
                    type="button"
                    @click="
                      emit('prepare', {
                        kind: 'transfer',
                        agentId: row.id,
                        newOwnerId: person.id,
                        revision: row.revision,
                      })
                    "
                  >
                    Revisar transferência
                  </button>
                </div>
              </template>
              <nav
                v-if="candidates.total > 20"
                class="pagination"
                aria-label="Titulares encontrados"
              >
                <button
                  type="button"
                  class="secondary"
                  :disabled="candidates.page === 1"
                  @click="load(candidates.page - 1, true)"
                >
                  Titulares anteriores
                </button>
                <button
                  type="button"
                  class="secondary"
                  :disabled="candidates.page * 20 >= candidates.total"
                  @click="load(candidates.page + 1, true)"
                >
                  Próximos titulares
                </button>
              </nav>
            </template>
          </template>
        </template>
        <p v-else class="field-help">
          Sem titular vinculado. Reativação e transferência indisponíveis.
        </p>
      </template>
    </article>
    <nav v-if="result && result.total > 20" class="pagination" aria-label="Páginas do diretório">
      <button
        type="button"
        class="secondary"
        :disabled="result.page === 1"
        @click="load(result.page - 1)"
      >
        Anterior
      </button>
      <button
        type="button"
        class="secondary"
        :disabled="result.page * 20 >= result.total"
        @click="load(result.page + 1)"
      >
        Próxima
      </button>
    </nav>
  </fieldset>
</template>
<style scoped>
.directory,
.entry,
label {
  display: grid;
  gap: 0.65rem;
  min-width: 0;
  overflow-wrap: anywhere;
}
.directory {
  border: 0;
  padding: 0;
  margin: 0;
}
[tabindex="-1"] {
  scroll-margin-top: 6rem;
}
legend {
  font-size: 1rem;
  font-weight: 650;
  padding: 0 0 0.75rem;
}
.filters,
.summary,
.select-agent {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.7rem;
}
.filters {
  align-items: flex-end;
}
.filters label {
  flex: 1 1 15rem;
}
.filters label,
.filters input,
.filters select,
.filters button {
  margin: 0;
}
.filters label {
  gap: 0.5rem;
}
.summary {
  justify-content: space-between;
}
.summary span {
  background: var(--panel-3);
  padding: 0.25rem 0.6rem;
  border-radius: 6px;
}
.entry {
  border: 1px solid var(--line);
  border-radius: 0.75rem;
  padding: 1rem;
  background: var(--panel-2);
}
.entry p,
.directory > p {
  margin: 0;
}
button,
.select-agent {
  justify-self: start;
}
input[type="checkbox"] {
  width: auto;
}
input,
select {
  min-width: 0;
  max-width: 100%;
}
</style>
