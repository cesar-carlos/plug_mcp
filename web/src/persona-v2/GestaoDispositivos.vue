<script setup lang="ts">
import { ref, onUnmounted } from "vue";
import type { Services } from "./gestao/services";
import type { GestaoJson } from "./gestao/adapter";
import { changePush, supportsPush } from "./gestao/browser-push";
const props = defineProps<{ services: Services; account: string; api: GestaoJson }>();
const status = ref("");
const busy = ref(false);
const available = ref(false);
const consent = ref(false);
const ids = ref("");
type Lease = { agentIds: string[]; issuedAt: string; expiresAt: string };
const lease = ref<Lease>();
let timer: number | undefined;
let mounted = true;
function discard() {
  window.clearTimeout(timer);
  lease.value = undefined;
  ids.value = "";
}
onUnmounted(() => {
  mounted = false;
  discard();
});
async function check() {
  busy.value = true;
  available.value = false;
  try {
    if (!navigator.onLine) throw new Error();
    const enabled = await props.services.pushAvailable();
    available.value = enabled && supportsPush() && Notification.permission !== "denied";
    status.value = !enabled
      ? "Notificações indisponíveis no servidor."
      : !supportsPush()
        ? "Este navegador não oferece notificações."
        : Notification.permission === "denied"
          ? "Notificações bloqueadas pelo navegador."
          : "Notificações disponíveis. Verificar não altera sua inscrição.";
  } catch {
    status.value = "Não foi possível conferir a disponibilidade.";
  } finally {
    busy.value = false;
  }
}
async function push(enable: boolean) {
  if (busy.value || !consent.value) return;
  busy.value = true;
  try {
    status.value = await changePush(props.api, props.account, enable, () => mounted);
    if (enable && Notification.permission === "denied") available.value = false;
  } catch {
    status.value =
      "Alteração não confirmada. Confira a permissão do navegador. Para interromper os avisos, remova a inscrição.";
  } finally {
    busy.value = false;
    consent.value = false;
  }
}
async function local() {
  if (busy.value) return;
  busy.value = true;
  const agentIds = ids.value.trim().split(/[\s,]+/);
  status.value = "";
  try {
    if (!navigator.onLine) throw new Error();
    const snapshot = await props.api<Lease>("/api/admin/dispositivos/leitura-local", { agentIds });
    if (!mounted) return;
    const remaining = Date.parse(snapshot.expiresAt) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 86400000) throw new Error();
    discard();
    lease.value = snapshot;
    timer = window.setTimeout(discard, remaining);
  } catch {
    status.value =
      "Não foi possível confirmar o acesso. Confira os identificadores, as permissões e a conexão.";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <fieldset class="access-card" :disabled="busy">
    <legend>Dispositivos e notificações</legend>
    <p>Conta titular · {{ account }}</p>
    <button type="button" @click="check">Verificar disponibilidade</button>
    <template v-if="supportsPush()">
      <p>
        Os avisos são genéricos. A inscrição permanece neste navegador após sair da conta. Remova a
        inscrição antes de deixar um dispositivo compartilhado.
      </p>
      <label
        ><input v-model="consent" type="checkbox" />Autorizo alterar a inscrição deste navegador
        para a conta titular.</label
      >
      <button v-if="available" type="button" :disabled="!consent" @click="push(true)">
        Ativar notificações
      </button>
      <button class="secondary" type="button" :disabled="!consent" @click="push(false)">
        Remover inscrição
      </button>
    </template>
    <h4>Conferir acesso sem conexão</h4>
    <p>
      Guarde nesta tela a última confirmação de acesso a agentes ativos. Ao sair da tela ou expirar
      a sessão, a lista é descartada. Consultas e alterações exigem conexão.
    </p>
    <template v-if="lease">
      <p>
        Confirmado em {{ new Date(lease.issuedAt).toLocaleString("pt-BR") }} · válido até
        {{ new Date(lease.expiresAt).toLocaleTimeString("pt-BR") }}
      </p>
      <ul>
        <li v-for="agent in lease.agentIds" :key="agent">{{ agent }}</li>
      </ul>
      <button type="button" @click="discard">Descartar lista</button>
    </template>
    <form v-else @submit.prevent="local">
      <label
        >Identificadores de até 100 agentes, separados por vírgula<textarea
          v-model="ids"
          maxlength="3800"
          required
        />
      </label>
      <button>Conferir e guardar nesta tela</button>
    </form>
    <p role="status" aria-live="polite">{{ busy ? "Aguarde…" : status }}</p>
  </fieldset>
</template>
