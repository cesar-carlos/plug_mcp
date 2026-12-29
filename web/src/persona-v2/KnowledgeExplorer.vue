<script setup lang="ts">
import TokenShortcuts from "./TokenShortcuts.vue";
import { RouterLink } from "vue-router";
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import KnowledgeFeedbackForm from "./KnowledgeFeedbackForm.vue";
import KnowledgeGraphPanel from "./KnowledgeGraphPanel.vue";
import KnowledgeSearchPanel from "./KnowledgeSearchPanel.vue";
import { useErrorSummary } from "./useErrorSummary";
import {
  knowledgeExplorerErrorMessage,
  knowledgeFeedbackTarget,
  type KnowledgeSearchMatch,
} from "./knowledge-explorer";

const bearer = defineModel<string>("bearer", { required: true });
const pendingToken = ref("");
const tokenField = ref<HTMLInputElement>();
const searchPanel = ref<InstanceType<typeof KnowledgeSearchPanel>>();
const sessionVersion = ref(0);
const props = defineProps<{
  personaId: string;
  hasPublications: boolean;
  call: <T>(tool: string, args: unknown) => Promise<T>;
  disabled: boolean;
  confirmDiscard: () => Promise<boolean>;
}>();
const emit = defineEmits<{ lock: [value: boolean]; dirty: [boolean] }>();
const feedbackItem = ref<{
  skillId: string;
  publicationId: string;
  itemId: string;
  label: string;
}>();
const feedbackDirty = ref(false);
const busy = ref(false);
const failEpoch = ref(0);
const message = ref("");
const { error, errorSummary } = useErrorSummary();
let generation = 0;
let live = true;
function reset(): void {
  pendingToken.value = "";
  sessionVersion.value++;
  feedbackItem.value = undefined;
  feedbackDirty.value = false;
  emit("dirty", false);
  generation++;
  failEpoch.value++;
  error.value = "";
  message.value = "";
}
watch([() => props.personaId, bearer], reset);
async function useToken(): Promise<void> {
  if (busy.value || props.disabled || bearer.value.trim() || !pendingToken.value.trim()) return;
  bearer.value = pendingToken.value.trim();
  pendingToken.value = "";
  await nextTick();
  searchPanel.value?.focusQuestion();
}
async function forgetToken(): Promise<void> {
  if (busy.value || props.disabled || (feedbackDirty.value && !(await props.confirmDiscard())))
    return;
  bearer.value = "";
  await nextTick();
  tokenField.value?.focus();
}
onBeforeUnmount(() => {
  live = false;
  reset();
});
function invalidate(): void {
  generation++;
}
async function run(action: (current: () => boolean) => Promise<void>): Promise<void> {
  if (busy.value || props.disabled || !bearer.value.trim()) {
    return;
  }
  const version = ++generation;
  busy.value = true;
  emit("lock", true);
  error.value = "";
  message.value = "";
  const current = () => live && generation === version;
  try {
    const context = await props.call<{ id: string }>("obter_contexto_persona", {});
    if (!current()) {
      return;
    }
    if (context.id !== props.personaId) {
      throw new Error("Este token pertence a outra persona.");
    }
    await action(current);
  } catch (cause) {
    if (current()) {
      failEpoch.value++;
      error.value = knowledgeExplorerErrorMessage(cause);
    }
  } finally {
    busy.value = false;
    emit("lock", false);
  }
}
async function chooseFeedback(
  match: KnowledgeSearchMatch,
  item: KnowledgeSearchMatch["items"][number],
): Promise<void> {
  if (feedbackDirty.value && !(await props.confirmDiscard())) {
    return;
  }
  feedbackItem.value = knowledgeFeedbackTarget(match, item);
}
</script>
<template>
  <section aria-label="Explorar conhecimento autorizado">
    <h2>Conhecimento disponível ao consumidor</h2>
    <p>
      A busca e o grafo mostram apenas as publicações permitidas pelo token da persona. Nenhuma
      consulta é executada na base.
    </p>
    <template v-if="!bearer.trim()">
      <p class="notice">
        <template v-if="!hasPublications">
          Para começar, publique uma consulta e conceda acesso a ela em um token da persona.
          <RouterLink :to="{ name: 'training' }">Abrir treinamentos</RouterLink>
        </template>
        <template v-else
          >Cole abaixo um token com acesso às publicações desta persona ou gerencie os acessos em
          Tokens e conexões.</template
        >
        <TokenShortcuts />
      </p>
      <form class="token-entry" aria-label="Acesso ao conhecimento" @submit.prevent="useToken">
        <label
          >Token da persona
          <input
            ref="tokenField"
            v-model="pendingToken"
            type="password"
            autocomplete="off"
            :disabled="busy || disabled"
            required
          />
        </label>
        <button :disabled="busy || disabled || !pendingToken.trim()">Usar nesta sessão</button>
      </form>
      <p class="field-help">
        O token fica só nesta aba. A primeira solicitação verifica se ele pertence à persona
        selecionada.
      </p>
    </template>
    <details v-else>
      <summary>Token informado nesta sessão</summary>
      <p>
        Guarde uma cópia antes de descartar. Esta ação limpa a busca e o token da página sem revogar
        o acesso.
      </p>
      <button type="button" class="secondary" :disabled="busy || disabled" @click="forgetToken">
        Descartar token desta sessão
      </button>
    </details>
    <p v-if="error" ref="errorSummary" class="error" role="alert" tabindex="-1">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <fieldset :disabled="disabled || busy || !bearer.trim()">
      <KnowledgeSearchPanel
        ref="searchPanel"
        :key="`search:${sessionVersion}`"
        :call="call"
        :run="run"
        :invalidate="invalidate"
        :fail-epoch="failEpoch"
        @feedback="chooseFeedback"
        @status="message = $event"
      />
      <KnowledgeGraphPanel
        :key="`graph:${sessionVersion}`"
        :call="call"
        :run="run"
        :invalidate="invalidate"
        :fail-epoch="failEpoch"
        @status="message = $event"
      />
    </fieldset>
    <KnowledgeFeedbackForm
      v-if="feedbackItem"
      :key="`${feedbackItem.publicationId}:${feedbackItem.itemId}`"
      :persona-id="personaId"
      :item="feedbackItem"
      :call="call"
      :disabled="disabled || busy"
      @lock="emit('lock', $event)"
      @dirty="
        feedbackDirty = $event;
        emit('dirty', $event);
      "
    />
  </section>
</template>
<style scoped>
.token-entry {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: end;
}
.token-entry label {
  flex: 1 1 18rem;
  min-width: 0;
  margin: 0;
}
.token-entry button {
  margin: 0;
}
</style>
