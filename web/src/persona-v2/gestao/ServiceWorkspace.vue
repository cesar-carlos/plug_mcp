<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ClientReview from "./ClientReview.vue";
import GestaoAdminMetricas from "../GestaoAdminMetricas.vue";
import GestaoDispositivos from "../GestaoDispositivos.vue";
import ClientAnnouncements from "./ClientAnnouncements.vue";
import { availableServices, createServices, type Services } from "./services";
import type { GestaoJson } from "./adapter";
import type { GestaoSession } from "./types";
const props = defineProps<{
  session: GestaoSession;
  api: GestaoJson;
  ai?: boolean;
  prepareClients?: boolean;
  globalAdmin?: boolean;
}>();
const enabled = computed(() => availableServices(props.session));
const services = computed(() => createServices(props.api, props.session));
const deviceProps = computed(() => ({
  api: props.api,
  account: props.session.actor.id,
  services: services.value,
}));
const rows = ref<string[]>();
const busy = ref(false);
const error = ref(false);
const search = ref("");
const agentStatus = ref("");
const clientRows = ref<Awaited<ReturnType<Services["clients"]>>>();
const clientFilter = ref("");
const clientStatus = ref("");
const clientPage = ref(1);
const approvedClients = ref<string[]>([]);
const decisionLabels: Record<string, string> = {
  approve: "Aprovar cadastro",
  reject: "Recusar cadastro",
  active: "Reativar cliente",
  blocked: "Bloquear cliente",
};
function decide(id: string, action: string) {
  if (
    !window.confirm(
      decisionLabels[action] +
        " · " +
        id +
        "? A decisão afeta o cadastro. Reativar a conta não recupera permissões revogadas.",
    )
  )
    return;
  return show(async () => {
    const current = generation;
    await props.api("/api/gestao/clientes/" + id + "/decidir", { confirmed: true, action });
    const data = await services.value.client(id);
    if (current === generation)
      clientRows.value = clientRows.value?.map((item) => (item.id === id ? data : item));
    return ["Cadastro atualizado."];
  });
}
function revoke(clientId: string) {
  const agent = agentId.value;
  if (
    !window.confirm(
      "Revogar o acesso de " +
        clientId +
        " ao agente " +
        agent +
        "? O treinamento será preservado.",
    )
  )
    return;
  return show(async () => {
    await props.api("/api/gestao/agentes/" + agent + "/revogar", { clientId, confirmed: true });
    return ["Acesso revogado."];
  });
}
const statuses: Record<string, string> = {
  active: "Ativo",
  blocked: "Bloqueado",
  rejected: "Recusado",
  pending: "Pendente",
};
const matchingClients = computed(() => {
  const term = clientFilter.value.trim().toLocaleLowerCase("pt-BR");
  return (
    clientRows.value?.filter(
      (row) =>
        (!clientStatus.value || row.status === clientStatus.value) &&
        (!term || row.id.includes(term) || row.name?.toLocaleLowerCase("pt-BR").includes(term)),
    ) ?? []
  );
});
const pageClients = computed(() =>
  matchingClients.value.slice((clientPage.value - 1) * 20, clientPage.value * 20),
);
watch([clientFilter, clientStatus], () => {
  clientPage.value = 1;
  rows.value = undefined;
});
watch(matchingClients, (items) => {
  clientPage.value = Math.min(clientPage.value, Math.max(1, Math.ceil(items.length / 20)));
});
const agentId = ref("");
watch(agentId, () => {
  approvedClients.value = [];
});
const attempt = ref("");
const operation = ref("");
const fingerprint = ref("");
const catalog = ref<Awaited<ReturnType<Services["catalog"]>>>();
const labels = {
  ping: "Conexão",
  live: "Processo",
  ready: "Prontidão",
  redis: "Redis",
  saude: "Estado geral",
};
let generation = 0;
watch(
  () => props.session,
  () => {
    generation++;
    agentId.value = search.value = attempt.value = operation.value = fingerprint.value = "";
    error.value = busy.value = false;
    rows.value = catalog.value = undefined;
    clientRows.value = undefined;
    clientFilter.value = clientStatus.value = agentStatus.value = "";
    clientPage.value = 1;
  },
);
async function show(load: () => Promise<string[]>) {
  if (busy.value) return;
  const request = ++generation;
  approvedClients.value = [];
  busy.value = true;
  error.value = false;
  rows.value = undefined;
  try {
    const result = await load();
    if (request === generation) rows.value = result;
  } catch {
    if (request === generation) error.value = true;
  } finally {
    if (request === generation) busy.value = false;
  }
}
async function list(page: number) {
  await show(async () => {
    const current = generation;
    catalog.value = undefined;
    const data = await services.value.catalog(search.value, page, agentStatus.value);
    if (current === generation) catalog.value = data;
    return [];
  });
}
function clients() {
  return show(async () => {
    const current = generation;
    clientRows.value = undefined;
    const data = await services.value.clients();
    if (current === generation) clientRows.value = data;
    return [];
  });
}
function refreshClient(id: string) {
  return show(async () => {
    const current = generation;
    const data = await services.value.client(id);
    if (current === generation)
      clientRows.value = clientRows.value?.map((item) => (item.id === id ? data : item));
    return [data.name + " · " + (statuses[data.status] ?? "Estado desconhecido") + " · " + id];
  });
}
function details(id: string) {
  return show(async () => {
    const current = generation;
    const data = await services.value.agent(id);
    const item = catalog.value?.items.find((row) => row.agentId === id);
    if (current === generation && item) {
      item.name = data.name;
      item.status = data.status;
    }
    return [
      data.name + " · " + id,
      "Versão do perfil " + data.profileVersion,
      "Cadastro em " + new Date(data.createdAt).toLocaleString("pt-BR"),
      "Última atualização em " + new Date(data.updatedAt).toLocaleString("pt-BR"),
    ];
  });
}
function approved() {
  return show(async () => {
    const current = generation;
    const agent = agentId.value;
    const ids = await services.value.approved(agent);
    if (current === generation && agent === agentId.value) approvedClients.value = [...ids];
    return ids.length
      ? ids.map((id) =>
          [clientRows.value?.find((item) => item.id === id)?.name, id].filter(Boolean).join(" · "),
        )
      : ["Nenhum cliente autorizado para este agente."];
  });
}
function probe() {
  const moduleLabels: Record<string, string> = {
    adapter: "Conexões",
    socketRateLimit: "Limite Socket",
    restRateLimit: "Limite REST",
    idempotency: "Deduplicação",
    agentEventStream: "Eventos do agente",
  };
  return show(async () => [
    "Verificação em " + new Date().toLocaleString("pt-BR"),
    ...(await services.value.diagnostics()).flatMap((item) => [
      labels[item.route] +
        " — " +
        (item.available === null
          ? "Sem confirmação"
          : item.available
            ? "Disponível"
            : "Indisponível"),
      ...Object.entries(item.modules ?? {}).map(
        ([name, module]) =>
          (moduleLabels[name] ?? "Módulo") +
          " · " +
          (module.active
            ? "Ativo"
            : module.reason === "skipped"
              ? "Sem configuração"
              : module.reason === "circuit_open"
                ? "Circuito aberto"
                : "Desconectado"),
      ),
    ]),
  ]);
}
function registration() {
  return show(async () => {
    const version = await services.value.installationVersion(agentId.value);
    return [
      "Agente original da sua conta · " + agentId.value,
      version > 0
        ? "Versão de instalação " + version
        : "Sem versão de instalação confirmada no servidor.",
      "A revisão do perfil é independente. A versão da instalação não comprova conexão ou acesso à base.",
      "Para recuperar, abra o agente no computador de destino e confirme este identificador com o proprietário. Mantenha a chave no agente. Se a resposta se perder, confira o registro antes de repetir.",
      "Após recuperar, confira o perfil, o ODBC e as credenciais da base no computador.",
    ];
  });
}
function event() {
  return show(async () => {
    const result = await services.value.event(attempt.value);
    return [result.name + " — " + result.count + " destinatários locais. Entrega não confirmada."];
  });
}
function receipt() {
  return show(async () => [
    (await services.value.receipt(operation.value, fingerprint.value)).replaceAll("_", " "),
  ]);
}
</script>
<template>
  <template v-if="globalAdmin">
    <GestaoAdminMetricas
      v-if="enabled.includes('F09')"
      :services="services"
      :ai="!!ai"
      :prepare-directory="!!prepareClients"
    />
  </template>
  <section v-else-if="enabled.length" class="gestao-workspace" aria-labelledby="hub-services">
    <h3 id="hub-services">Serviços da conta</h3>
    <ClientReview
      v-if="ai && prepareClients && session.profile === 'management' && enabled.includes('F01')"
      :key="session.actor.id"
      :api="api"
      @changed="
        clientRows = undefined;
        approvedClients = [];
        rows = undefined;
      "
    />
    <fieldset :disabled="busy" class="access-card">
      <legend>Consultas</legend>
      <button v-if="enabled.includes('F01')" type="button" @click="clients">Listar clientes</button>
      <div v-if="enabled.includes('F01') && clientRows" class="access-card">
        <h4>Meus clientes</h4>
        <label
          >Buscar por nome ou identificador<input
            v-model="clientFilter"
            type="search"
            maxlength="120"
        /></label>
        <label
          >Estado do cadastro<select v-model="clientStatus">
            <option value="">Todos</option>
            <option v-for="(label, key) in statuses" :key="key" :value="key">{{ label }}</option>
          </select></label
        >
        <p role="status">{{ matchingClients.length }} de {{ clientRows.length }} clientes</p>
        <article v-for="item in pageClients" :key="item.id">
          <strong>{{ item.name }} · {{ statuses[item.status] ?? "Estado desconhecido" }}</strong>
          <span>{{ item.id }}</span>
          <button
            type="button"
            class="secondary"
            :aria-label="'Atualizar cadastro de ' + item.name"
            @click="refreshClient(item.id)"
          >
            Atualizar estado
          </button>
          <button
            v-for="action in item.status === 'pending'
              ? ['approve', 'reject']
              : item.status === 'active'
                ? ['blocked']
                : item.status === 'blocked'
                  ? ['active']
                  : []"
            :key="action"
            type="button"
            @click="decide(item.id, action)"
          >
            {{ decisionLabels[action] }}
          </button>
        </article>
        <div v-if="matchingClients.length > 20">
          <button type="button" :disabled="clientPage === 1" @click="clientPage--">
            Clientes anteriores</button
          ><button
            type="button"
            :disabled="clientPage * 20 >= matchingClients.length"
            @click="clientPage++"
          >
            Próximos clientes
          </button>
        </div>
      </div>
      <button v-if="enabled.includes('F04')" type="button" @click="probe">
        Verificar serviços
      </button>
      <form v-if="enabled.includes('F03')" @submit.prevent="list(1)">
        <label
          >Pesquisar no meu catálogo<input
            v-model="search"
            maxlength="120"
            type="search"
            @input="
              catalog = undefined;
              rows = undefined;
            "
        /></label>
        <label
          >Estado do agente<select
            v-model="agentStatus"
            @change="
              catalog = undefined;
              rows = undefined;
            "
          >
            <option value="">Todos</option>
            <option value="active">Ativo</option>
            <option value="inactive">Inativo</option>
          </select></label
        >
        <button>Buscar agentes</button>
        <template v-if="catalog">
          <p role="status">
            Página {{ catalog.page }} de
            {{ Math.max(1, Math.ceil(catalog.total / catalog.pageSize)) }} ·
            {{ catalog.total }} agentes
          </p>
          <p v-if="!catalog.items.length">Nenhum agente encontrado.</p>
          <article v-for="item in catalog.items" :key="item.agentId">
            <strong>{{ item.name }}</strong> ·
            {{ item.status === "active" ? "Ativo" : "Inativo" }} ·
            {{
              item.connectionObservedOnThisInstance
                ? "Conectado nesta instância"
                : "Conexão não observada nesta instância"
            }}
            <p>{{ item.agentId }}</p>
            <button type="button" class="secondary" @click="details(item.agentId)">
              Detalhes do agente
            </button>
            <button
              v-if="enabled.some((key) => ['F02', 'F07', 'F10'].includes(key))"
              type="button"
              @click="
                agentId = item.agentId;
                rows = undefined;
              "
            >
              Selecionar agente
            </button>
          </article>
          <button type="button" :disabled="catalog.page <= 1" @click="list(catalog.page - 1)">
            Anterior
          </button>
          <button
            type="button"
            :disabled="catalog.page * catalog.pageSize >= catalog.total"
            @click="list(catalog.page + 1)"
          >
            Próxima
          </button>
        </template>
      </form>
      <div v-if="enabled.some((key) => ['F02', 'F07', 'F10'].includes(key))">
        <label
          >Identificador do agente<input
            v-model.trim="agentId"
            maxlength="36"
            @input="rows = undefined"
        /></label>
        <button v-if="enabled.includes('F02')" type="button" :disabled="!agentId" @click="approved">
          Clientes autorizados
        </button>
        <button
          v-for="id in approvedClients"
          :key="id"
          type="button"
          class="secondary"
          @click="revoke(id)"
        >
          Revogar acesso de {{ id }}
        </button>
        <button
          v-if="enabled.includes('F07')"
          type="button"
          :disabled="!agentId"
          @click="show(() => services.actions(agentId))"
        >
          Ações autorizadas
        </button>
        <button
          v-if="enabled.includes('F10')"
          type="button"
          :disabled="!agentId"
          @click="registration"
        >
          Verificar instalação
        </button>
      </div>
      <form v-if="enabled.includes('F06')" @submit.prevent="event">
        <label
          >Tentativa de emissão do evento<input
            v-model.trim="attempt"
            required
            maxlength="36"
            @input="rows = undefined"
        /></label>
        <button>Conferir emissão</button>
      </form>
      <form v-if="enabled.includes('F08')" @submit.prevent="receipt">
        <label
          >Identificador da operação<input
            v-model.trim="operation"
            required
            maxlength="36"
            @input="rows = undefined"
        /></label>
        <label
          >Identificador de conteúdo (fingerprint)<input
            v-model.trim="fingerprint"
            required
            pattern="[a-f0-9]{64}"
            maxlength="64"
            @input="rows = undefined"
        /></label>
        <button>Consultar comprovante</button>
      </form>
    </fieldset>
    <p v-if="busy" role="status">Consultando…</p>
    <p v-if="error" role="alert">
      Não foi possível confirmar a consulta. Confira a conta, os identificadores e suas permissões.
    </p>
    <section v-if="rows?.length" aria-live="polite" class="access-card">
      <h4>Resultado</h4>
      <ul>
        <li v-for="(row, index) in rows" :key="index">{{ row }}</li>
      </ul>
    </section>
    <ClientAnnouncements
      v-if="enabled.includes('F06')"
      :api="api"
      :account="session.actor.id"
      @attempt="
        attempt = $event;
        rows = undefined;
      "
    />
    <GestaoDispositivos v-if="enabled.includes('F05')" v-bind="deviceProps" />
    <RouterLink v-if="enabled.includes('F09')" :to="{ name: 'gestao-global' }">
      Abrir administração global
    </RouterLink>
  </section>
</template>
<style scoped>
fieldset,
form,
article,
fieldset div {
  display: grid;
  gap: 0.75rem;
  min-width: 0;
}
fieldset,
section {
  overflow-wrap: anywhere;
}
button {
  justify-self: start;
}
</style>
