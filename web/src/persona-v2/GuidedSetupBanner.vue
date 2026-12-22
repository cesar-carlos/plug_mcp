<script setup lang="ts">
import { RouterLink } from "vue-router";
import UiIcon from "./UiIcon.vue";
import { useId } from "vue";
import type { PersonaProgress, ProgressStep } from "../../../src/domain/persona-v2/console";
import { progressDestination, progressStateLabels } from "./use-persona-progress";
const props = defineProps<{
  open: boolean;
  loading: boolean;
  error: string;
  progress?: PersonaProgress;
  nextStep?: ProgressStep;
  pendingCount: number;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; reload: []; sources: [] }>();
const contentId = useId();
function toggle(): void {
  emit("update:open", !props.open);
}
</script>
<template>
  <section aria-label="Guia passo a passo" class="guided-setup" :aria-busy="loading">
    <div class="guided-setup-heading">
      <h3><UiIcon name="guide" />Guia passo a passo</h3>
      <span v-if="open && !error && pendingCount > 1" class="guide-target">
        {{ pendingCount }} etapas pendentes
      </span>
      <button
        type="button"
        class="secondary guide-reload"
        title="Atualizar guia"
        aria-label="Atualizar guia"
        :disabled="loading"
        @click="emit('reload')"
      >
        <UiIcon name="refresh" />
      </button>
      <button
        type="button"
        class="secondary"
        :aria-expanded="open"
        :aria-controls="contentId"
        @click="toggle"
      >
        {{ open ? "Ocultar guia" : "Mostrar guia" }}
      </button>
    </div>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <p v-if="!open" class="field-help guided-setup-summary">
      {{
        error
          ? "Não foi possível atualizar o roteiro. Abra o guia para conferir."
          : loading
            ? "Conferindo os próximos passos…"
            : nextStep
              ? `Próximo passo: ${nextStep.label}`
              : progress
                ? "Nenhum passo pendente no roteiro conferido. Disponibilidade remota exige verificação."
                : "Abra o guia para conferir os próximos passos."
      }}
    </p>
    <div v-show="open" :id="contentId">
      <p v-if="loading && !progress" role="status">Conferindo os próximos passos…</p>
      <template v-else-if="!error && nextStep">
        <aside class="next-step" aria-label="Próximo passo recomendado">
          <strong>{{ nextStep.label }} · {{ progressStateLabels[nextStep.state] }}</strong>
          <p>{{ nextStep.reason }}</p>
          <RouterLink
            :to="progressDestination(nextStep.area)"
            @click.exact="nextStep.area === 'sources' && emit('sources')"
            >Continuar: {{ nextStep.action }}</RouterLink
          >
        </aside>
      </template>
      <p v-else-if="!error && progress">
        Nenhum passo pendente no roteiro conferido às
        {{ new Date(progress.checkedAt).toLocaleTimeString("pt-BR") }}. Disponibilidade remota ainda
        precisa de verificação.
      </p>
    </div>
  </section>
</template>
