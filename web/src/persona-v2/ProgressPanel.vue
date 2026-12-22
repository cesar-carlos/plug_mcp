<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import {
  progressDestination,
  progressStateLabels,
  type usePersonaProgress,
} from "./use-persona-progress";
import UiIcon from "./UiIcon.vue";
const props = defineProps<{ guide: ReturnType<typeof usePersonaProgress> }>();
const { progress, loading, error, nextStep, load } = props.guide;
const count = computed(
  () => progress.value?.steps.filter((step) => step.state === "concluido").length ?? 0,
);
const errorSummary = ref<HTMLElement>();
watch(error, async (value) => {
  if (!value) return;
  await nextTick();
  errorSummary.value?.focus();
});
</script>
<template>
  <section aria-label="Roteiro da persona" :aria-busy="loading">
    <div class="progress-header">
      <h3>Próximos passos</h3>
      <button type="button" class="secondary" :disabled="loading" @click="load">
        <UiIcon name="refresh" />Atualizar roteiro
      </button>
    </div>
    <div v-if="progress?.steps.length" class="progress-count">
      <progress
        :value="count"
        :max="progress.steps.length"
        aria-label="Etapas concluídas"
      ></progress>
      <span>{{ count }} de {{ progress.steps.length }} concluídas</span>
    </div>
    <p v-if="error" ref="errorSummary" role="alert" tabindex="-1" class="error">{{ error }}</p>
    <p v-if="loading" role="status">Conferindo os próximos passos…</p>
    <aside v-if="nextStep" class="next-step" aria-label="Próximo passo recomendado">
      <strong>{{ nextStep.label }} · {{ progressStateLabels[nextStep.state] }}</strong>
      <p>{{ nextStep.reason }}</p>
      <RouterLink :to="progressDestination(nextStep.area)"
        >Continuar: {{ nextStep.action }}</RouterLink
      >
    </aside>
    <ol v-if="progress" class="onboarding">
      <li v-for="(step, index) in progress.steps" :key="step.id" :data-state="step.state">
        <span aria-hidden="true" class="step-number"
          ><UiIcon v-if="step.state === 'concluido'" name="check" /><template v-else>{{
            index + 1
          }}</template></span
        >
        <div>
          <strong>{{ step.label }} · {{ progressStateLabels[step.state] }}</strong>
          <p>{{ step.reason }}</p>
          <RouterLink :to="progressDestination(step.area)">{{ step.action }}</RouterLink>
        </div>
      </li>
    </ol>
    <p v-if="progress" class="field-help">
      Conferido em
      {{ new Date(progress.checkedAt).toLocaleString("pt-BR", { timeZoneName: "short" }) }}.
      Disponibilidade remota ainda precisa de verificação.
    </p>
  </section>
</template>
