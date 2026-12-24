<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from "vue";
import type { GestaoJson } from "./adapter";
import type { SessionAccount, AgentSummary } from "./types";
const props = defineProps<{
  api: GestaoJson;
  account: SessionAccount;
  agents: readonly AgentSummary[];
}>();
const emit = defineEmits<{ refresh: [] }>();
const approved = computed(() => props.agents.filter((x) => x.accessStatus === "approved"));
const mode = ref("rpc.discover"),
  selected = ref<string[]>([]),
  agentId = ref(""),
  busy = ref(false),
  confirmed = ref(false);
const email = ref(""),
  password = ref(""),
  value = ref(""),
  secret = ref(""),
  message = ref("");
const labels: Record<string, string> = {
  "rpc.discover": "Consultar recursos de diagnóstico",
  "agent.getHealth": "Verificar saúde do agente",
  "agent.getProfile": "Consultar versão do perfil ao vivo",
  read: "Consultar token do vínculo",
  write: "Substituir token do vínculo",
  clear: "Limpar token do vínculo",
  leave: "Sair de um ou mais agentes",
};
const sensitive = computed(() => ["read", "write", "clear"].includes(mode.value));
let timer: number | undefined;
let generation = 0;
function reset() {
  generation++;
  window.clearTimeout(timer);
  password.value = value.value = secret.value = message.value = "";
  confirmed.value = false;
}
watch([mode, agentId, selected], reset);
watch(approved, () => {
  reset();
  agentId.value = "";
  selected.value = [];
});
onUnmounted(reset);
async function submit() {
  if (busy.value) return;
  const path = "/api/admin/contas/" + encodeURIComponent(props.account.accountRef);
  const action = mode.value;
  const current = ++generation;
  if ((sensitive.value || action === "leave") && !confirmed.value) return;
  busy.value = true;
  message.value = secret.value = "";
  try {
    if (action === "leave") {
      const { removed } = await props.api<{ removed: string[] }>(path + "/manutencao", {
        confirmed: true,
        action,
        agentIds: selected.value,
      });
      if (current !== generation) return;
      message.value =
        removed.length === selected.value.length
          ? "Saída confirmada."
          : "Confira os vínculos ainda ativos.";
      emit("refresh");
    } else if (sensitive.value) {
      const result = await props.api<{ clientToken?: string | null }>(path + "/manutencao", {
        confirmed: true,
        action: action === "clear" ? "write" : action,
        agentId: agentId.value,
        email: email.value,
        password: password.value,
        ...(action === "read" ? {} : { clientToken: action === "write" ? value.value : null }),
      });
      if (current !== generation) return;
      secret.value = result.clientToken ?? "";
      message.value =
        action === "read"
          ? secret.value
            ? "O valor será ocultado em 30 segundos."
            : "Sem token no vínculo."
          : "Alteração salva no vínculo.";
      timer = window.setTimeout(() => {
        secret.value = "";
      }, 30000);
    } else {
      const result = await props.api<{
        methods?: string[];
        status?: string;
        profile_version?: number;
        updated_at?: string;
        uptime_seconds?: number;
      }>(path + "/diagnostico", { method: action, agentId: agentId.value });
      if (current !== generation) return;
      if (result.methods)
        message.value =
          result.methods.map((m) => labels[m]).join(" · ") || "Nenhum diagnóstico anunciado.";
      else if (action === "agent.getProfile")
        message.value =
          "Versão do perfil " +
          (result.profile_version ?? "não informada") +
          (result.updated_at ? " · " + new Date(result.updated_at).toLocaleString("pt-BR") : "");
      else
        message.value =
          "Estado do agente " +
          (result.status ?? "desconhecido") +
          (result.uptime_seconds !== undefined
            ? " · " + result.uptime_seconds + " s em atividade"
            : "");
    }
  } catch {
    if (current === generation)
      message.value = "Sem confirmação. Atualize os vínculos antes de tentar novamente.";
  } finally {
    busy.value = false;
    password.value = value.value = "";
    confirmed.value = false;
  }
}
</script>
<template>
  <details v-if="approved.length" class="access-card" @toggle="reset">
    <summary>Diagnóstico, tokens e saída de agentes</summary>
    <form @submit.prevent="submit">
      <fieldset class="access-card" :disabled="busy">
        <legend>{{ account.displayName }}</legend>
        <label
          >Ação<select v-model="mode">
            <option v-for="(label, id) in labels" :key="id" :value="id">{{ label }}</option>
          </select></label
        >
        <template v-if="mode === 'leave'">
          <p>
            O acesso às bases dos agentes selecionados será interrompido. O treinamento será
            preservado.
          </p>
          <label v-for="item in approved" :key="item.agentId"
            ><input v-model="selected" type="checkbox" :value="item.agentId" />{{
              item.displayName
            }}
            · {{ item.agentId }}</label
          >
        </template>
        <label v-else
          >Agente autorizado<select v-model="agentId" required>
            <option value="">Escolha um agente</option>
            <option v-for="item in approved" :key="item.agentId" :value="item.agentId">
              {{ item.displayName }} · {{ item.agentId }}
            </option>
          </select></label
        >
        <template v-if="sensitive">
          <p>
            O token do vínculo é independente da credencial salva na base. Confirme a identidade do
            Cliente selecionado.
          </p>
          <label
            >E-mail<input v-model.trim="email" type="email" autocomplete="username" required
          /></label>
          <label
            >Senha<input
              v-model="password"
              type="password"
              autocomplete="current-password"
              required
          /></label>
          <label v-if="mode === 'write'"
            >Novo token<input
              v-model="value"
              type="password"
              autocomplete="off"
              maxlength="512"
              required
          /></label>
        </template>
        <label v-if="sensitive || mode === 'leave'"
          ><input v-model="confirmed" required type="checkbox" /> Confirmo a ação na conta e nos
          vínculos selecionados.</label
        >
        <button :disabled="mode === 'leave' ? !selected.length : !agentId">
          {{ labels[mode] }}
        </button>
        <p role="status">{{ message }}</p>
        <label v-if="secret"
          >Token do vínculo<input readonly :value="secret" autocomplete="off" /><button
            type="button"
            @click="reset"
          >
            Ocultar
          </button></label
        >
      </fieldset>
    </form>
  </details>
</template>
