<script setup lang="ts">
import { ref } from "vue";
import type { GestaoJson } from "./adapter";
const props = defineProps<{ api: GestaoJson; account: string }>();
const emit = defineEmits<{ attempt: [value: string] }>();
const labels = {
  maintenance: "Manutenção em andamento",
  ready: "Serviço disponível",
  unavailable: "Serviço indisponível",
};
type Status = keyof typeof labels;
type Review = {
  attemptId: string;
  eventName: string;
  status: Status;
  attachment: boolean;
  expiresAt: string;
  eventBytes: number;
  attachmentBytes: number;
};
const status = ref<Status>("maintenance");
const attachment = ref(false);
const busy = ref(false);
const review = ref<Review>();
const confirmed = ref(false);
const message = ref("");
const unknown = ref(false);
async function preview() {
  if (busy.value || unknown.value) return;
  busy.value = true;
  message.value = "";
  confirmed.value = false;
  try {
    if (!navigator.onLine) throw new Error();
    const data = await props.api<Review>("/api/admin/eventos/previa", {
      status: status.value,
      attachment: attachment.value,
    });
    if (
      data.status !== status.value ||
      data.attachment !== attachment.value ||
      data.eventName !== "client:custom.status.changed" ||
      !data.attemptId
    )
      throw new Error();
    review.value = data;
    emit("attempt", data.attemptId);
  } catch {
    message.value = "Não foi possível preparar o aviso.";
  } finally {
    busy.value = false;
  }
}
async function publish() {
  if (!review.value || busy.value || !confirmed.value || unknown.value) return;
  busy.value = true;
  if (!navigator.onLine || Date.parse(review.value.expiresAt) <= Date.now()) {
    message.value = "Confira a conexão e revise o aviso novamente.";
    review.value = undefined;
    busy.value = false;
    return;
  }
  const { attemptId } = review.value;
  review.value = undefined;
  try {
    const result = await props.api<{ localRecipients: number }>("/api/admin/eventos/publicar", {
      attemptId,
      confirmed: true,
    });
    message.value =
      "Emissão aceita para " +
      result.localRecipients +
      " assinante(s) locais. Entrega não confirmada.";
  } catch {
    unknown.value = true;
    message.value =
      "Emissão incerta. Confira a tentativa " +
      attemptId +
      " antes de criar outro aviso. Não repita o envio.";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <fieldset class="access-card" :disabled="busy">
    <legend>Aviso público da conta titular</legend>
    <p>{{ account }}</p>
    <p>
      Todos os assinantes conectados a esta instância podem receber o aviso, inclusive outras
      contas. A quantidade só fica disponível após o envio.
    </p>
    <template v-if="review">
      <strong>{{ labels[review.status] }}</strong>
      <p>
        {{ review.eventName }} · {{ review.status }} ·
        {{ review.attachment ? "Inclui status.json com o mesmo estado" : "Sem anexo" }}
      </p>
      <p>
        Evento de {{ review.eventBytes }} bytes<span v-if="review.attachment">
          e anexo de {{ review.attachmentBytes }} bytes</span
        >.
      </p>
      <p>Confirme até {{ new Date(review.expiresAt).toLocaleTimeString("pt-BR") }}.</p>
      <label
        ><input v-model="confirmed" type="checkbox" />Confirmo o envio público deste aviso.</label
      >
      <button type="button" :disabled="!confirmed" @click="publish">Publicar agora</button>
      <button type="button" class="secondary" @click="review = undefined">Cancelar</button>
    </template>
    <template v-else-if="!unknown">
      <label
        >Estado a comunicar<select v-model="status">
          <option v-for="(label, key) in labels" :key="key" :value="key">{{ label }}</option>
        </select></label
      >
      <label><input v-model="attachment" type="checkbox" />Anexar cópia do estado em JSON</label>
      <button type="button" @click="preview">Revisar aviso</button>
    </template>
    <p role="status">{{ busy ? "Aguarde…" : message }}</p>
  </fieldset>
</template>
