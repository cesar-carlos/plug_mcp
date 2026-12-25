<script setup lang="ts">
import { onMounted, ref } from "vue";
import { globalLabels, hasDirectoryAccess, ownerReadLabel } from "../owner-token-reduction";
interface Connection {
  connectionId: string;
  tokenId: string;
  clientId: string;
  applicationAvailable?: boolean;
  expiresAt: string;
  actions: string[];
  agentIds: string[];
}
const props = defineProps<{
  enabled: boolean;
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
  if (!props.enabled || active.value) return;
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
  if (!props.enabled || props.busy || active.value || pending.value !== id) return;
  pending.value = "";
  connections.value = [];
  refreshNeeded.value = true;
  await props.run(async () => {
    await props.api(endpoint + "/" + encodeURIComponent(id) + "/revogar", {});
    await refresh();
  });
}
onMounted(() => {
  if (props.enabled) return props.run(refresh);
});
</script>
<template>
  <section v-if="!enabled" aria-labelledby="oauth-disabled-title">
    <h3 id="oauth-disabled-title">OAuth administrativo indisponível</h3>
    <p>
      Use a conexão por token abaixo. Para conectar um aplicativo por OAuth, o administrador precisa
      cadastrar o identificador do aplicativo e seus endereços de retorno HTTPS na configuração da
      gestão. O cadastro da persona é separado.
    </p>
  </section>
  <section v-else aria-labelledby="oauth-admin-title">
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
      <p v-if="row.applicationAvailable === false" class="notice">
        Aplicativo ou endereço de retorno removido da configuração. O acesso está suspenso. Revogue
        a conexão para impedir a retomada se o cadastro for restaurado.
      </p>
      <p>
        {{
          row.actions.some((action) => Object.hasOwn(globalLabels, action))
            ? "Administração global"
            : "Gestão do proprietário"
        }}
        · Vencimento em {{ new Date(row.expiresAt).toLocaleString("pt-BR") }}
      </p>
      <p>
        {{ row.actions.map((action) => ownerReadLabel(action) ?? "Ação indisponível").join(" · ") }}
      </p>
      <p v-if="row.actions.includes('preparar_decisao_de_acesso')" class="field-help">
        A IA pode preparar a revisão. Aprovar ou recusar exige sua confirmação no navegador. Revogar
        a conexão invalida os links de revisão que ela gerou.
      </p>
      <p v-if="hasDirectoryAccess(row.actions)" class="field-help">
        O diretório, a auditoria e os dispositivos usam as permissões concedidas nesta conexão. O
        administrador também precisa autorizar o token em Tokens cadastrados durante a sessão atual.
        Toda alteração exige confirmação no navegador.
      </p>
      <p
        v-if="
          row.actions.includes('consultar_metricas_do_hub') ||
          row.actions.includes('preparar_status_usuario')
        "
        class="field-help"
      >
        As permissões de métricas e status de usuários abrangem toda a instância.
      </p>
      <p
        v-if="
          row.actions.includes('consultar_meu_cliente') ||
          row.actions.includes('listar_meus_clientes')
        "
        class="field-help"
      >
        A consulta de cadastros abrange todos os seus clientes. Os vínculos continuam limitados aos
        agentes autorizados.
      </p>
      <details v-if="row.agentIds.length">
        <summary>Agentes autorizados ({{ row.agentIds.length }})</summary>
        <ul>
          <li v-for="id in row.agentIds" :key="id">{{ id }}</li>
        </ul>
      </details>
      <p v-else class="field-help">Somente cadastros de clientes. Sem acesso a agentes.</p>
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
