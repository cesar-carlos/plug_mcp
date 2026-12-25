<script setup lang="ts">
import { ref, onUnmounted } from "vue";
import type { GestaoJson } from "./adapter";
const props = defineProps<{ api: GestaoJson }>();
const emit = defineEmits<{ changed: [] }>();
const labels = {
  approve: "Aprovar cadastro",
  reject: "Recusar cadastro",
  active: "Reativar cliente",
  blocked: "Bloquear cliente",
  revoke: "Revogar acesso ao agente",
};
type Preview = {
  action: keyof typeof labels;
  clientId: string;
  agentId?: string;
  expiresAt: string;
};
const code = ref("");
const pending = ref<Preview>();
const busy = ref(false);
const notice = ref("");
const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
let mounted = true;
let expiry: number | undefined;
function reset() {
  window.clearTimeout(expiry);
  pending.value = undefined;
  code.value = "";
  notice.value = "";
}
onUnmounted(() => {
  mounted = false;
  reset();
});
async function inspect() {
  if (!code.value || busy.value || pending.value) return;
  busy.value = true;
  notice.value = "";
  try {
    const review = code.value;
    const item = await props.api<Preview>("/api/gestao/clientes/revisao", { review });
    if (!mounted || code.value !== review) return;
    const remaining = Date.parse(item.expiresAt) - Date.now();
    if (
      !Object.hasOwn(labels, item.action) ||
      !id.test(item.clientId) ||
      (item.action === "revoke" ? !id.test(item.agentId ?? "") : item.agentId !== undefined) ||
      !(remaining > 0)
    )
      throw new Error();
    pending.value = item;
    expiry = window.setTimeout(() => {
      reset();
      notice.value = "Revisão expirada. Confira a situação do cliente antes de continuar.";
    }, remaining);
  } catch {
    reset();
    notice.value = "Código inválido, vencido ou sem acesso. Confira a conta e a solicitação.";
  } finally {
    busy.value = false;
  }
}
async function confirmChange() {
  const item = pending.value;
  if (!item || busy.value || Date.parse(item.expiresAt) <= Date.now()) return;
  const review = code.value;
  busy.value = true;
  reset();
  try {
    if (item.action === "revoke")
      await props.api("/api/gestao/agentes/" + item.agentId + "/revogar", {
        clientId: item.clientId,
        confirmed: true,
        review,
      });
    else
      await props.api("/api/gestao/clientes/" + item.clientId + "/decidir", {
        action: item.action,
        confirmed: true,
        review,
      });
    notice.value = "Alteração confirmada. Consulte a lista atualizada para conferir.";
  } catch {
    notice.value =
      "Sem confirmação. Confira o cadastro ou o vínculo antes de qualquer nova decisão.";
  } finally {
    busy.value = false;
    if (mounted) emit("changed");
  }
}
</script>
<template>
  <details class="access-card" @toggle="($event.target as HTMLDetailsElement).open || reset()">
    <summary>Revisar alteração de cliente proposta pela IA</summary>
    <form v-if="!pending" @submit.prevent="inspect">
      <label
        >Código de revisão da IA<input
          v-model.trim="code"
          type="password"
          maxlength="4096"
          autocomplete="off"
          :disabled="busy"
          required
      /></label>
      <button type="submit" :disabled="busy || !code">Conferir proposta</button>
    </form>
    <div v-else>
      <h4>{{ labels[pending.action] }}</h4>
      <p>Cliente {{ pending.clientId }}</p>
      <p v-if="pending.agentId">
        Agente {{ pending.agentId }}. O cliente perderá o acesso a este agente.
      </p>
      <p v-else>
        A mudança afeta o cadastro do cliente. A reativação não recupera permissões revogadas.
      </p>
      <p>Confirme até {{ new Date(pending.expiresAt).toLocaleTimeString("pt-BR") }}.</p>
      <button type="button" class="secondary" @click="reset">Cancelar</button>
      <button type="button" @click="confirmChange">Confirmar · {{ labels[pending.action] }}</button>
    </div>
    <p v-if="notice" role="status">{{ notice }}</p>
  </details>
</template>
