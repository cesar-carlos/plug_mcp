<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ownerReadLabel } from "../owner-token-reduction";
interface Connection {
  connectionId: string;
  tokenId: string;
  clientId: string;
  expiresAt: string;
  actions: string[];
  agentIds: string[];
}
const props = defineProps<{
  api: <T>(url: string, body?: unknown) => Promise<T>;
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
}>();
const endpoint = "/api/gestao/oauth/conexoes";
const connections = ref<Connection[]>([]);
const pending = ref("");
const refreshNeeded = ref(false);
const active = ref(false);
async function refresh() {
  pending.value = "";
  connections.value = [];
  refreshNeeded.value = true;
  active.value = true;
  try {
    const response = await props.api<{ connections: Connection[] }>(endpoint);
    connections.value = response.connections;
    refreshNeeded.value = false;
  } finally {
    active.value = false;
  }
}
async function revoke(id: string) {
  if (props.busy || active.value || pending.value !== id) return;
  pending.value = "";
  connections.value = [];
  refreshNeeded.value = true;
  await props.run(async () => {
    await props.api(endpoint + "/" + encodeURIComponent(id) + "/revogar", {});
    await refresh();
  });
}
onMounted(() => props.run(refresh));
</script>
<template>
  <section aria-labelledby="oauth-admin-title">
    <h3 id="oauth-admin-title">Conexões OAuth da gestão</h3>
    <p>
      Revogar uma conexão encerra apenas o acesso daquele aplicativo. O token original continua
      válido.
    </p>
    <button class="secondary" type="button" :disabled="busy || active" @click="run(refresh)">
      Atualizar conexões
    </button>
    <p v-if="refreshNeeded && !busy && !active" role="status" class="notice">
      Atualize a lista para conferir o estado antes de continuar.
    </p>
    <p v-else-if="!busy && !active && !connections.length" role="status">
      Nenhuma conexão de gestão ativa.
    </p>
    <article v-for="row in connections" :key="row.connectionId" class="access-card">
      <h4>{{ row.clientId }}</h4>
      <p>Conexão {{ row.connectionId }} · Token {{ row.tokenId }}</p>
      <p>Válida até {{ new Date(row.expiresAt).toLocaleString("pt-BR") }}</p>
      <p>
        {{ row.actions.map((action) => ownerReadLabel(action) ?? "Ação indisponível").join(" · ") }}
      </p>
      <p v-if="row.actions.includes('preparar_decisao_de_acesso')" class="field-help">
        A IA pode preparar a revisão. Aprovar ou recusar exige sua confirmação no navegador. Revogar
        a conexão invalida os links de revisão que ela gerou.
      </p>
      <details>
        <summary>Agentes autorizados ({{ row.agentIds.length }})</summary>
        <ul>
          <li v-for="id in row.agentIds" :key="id">{{ id }}</li>
        </ul>
      </details>
      <div v-if="pending === row.connectionId" class="access-actions">
        <button type="button" class="danger" :disabled="busy" @click="revoke(row.connectionId)">
          Confirmar revogação da conexão
        </button>
        <button type="button" class="secondary" :disabled="busy" @click="pending = ''">
          Cancelar
        </button>
      </div>
      <button
        v-else
        type="button"
        class="secondary"
        :disabled="!!pending || busy"
        @click="pending = row.connectionId"
      >
        Revogar conexão
      </button>
    </article>
  </section>
</template>
