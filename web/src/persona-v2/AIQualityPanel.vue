<script setup lang="ts">
import QualityCasesEditor from "./QualityCasesEditor.vue";
import type { EditorProps } from "./use-ai-quality-cases";
import { useAIQuality } from "./use-ai-quality";

const props = defineProps<EditorProps>();
const emit = defineEmits<{ lock: [value: boolean]; dirty: [value: boolean] }>();
const { summary, error, pending, load, clear, casesPending } = useAIQuality(props);
function lockCases(value: boolean) {
  casesPending.value = value;
  emit("lock", value);
}
</script>

<template>
  <details
    class="training-help ai-quality"
    @toggle="!($event.target as HTMLDetailsElement).open && clear()"
  >
    <summary>Qualidade da IA</summary>
    <p>
      Consulte os resultados da avaliação desta persona. As tentativas com falha também entram nos
      totais e nas médias.
    </p>
    <button type="button" class="secondary" :disabled="disabled || pending" @click="load">
      {{ pending ? "Carregando rodadas…" : summary ? "Atualizar resultados" : "Consultar rodadas" }}
    </button>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="summary === null" role="status">
      Nenhuma rodada compatível disponível para esta persona. Salvar casos não inicia uma avaliação.
      Os resultados aparecem aqui depois que o operador registrar uma rodada.
    </p>
    <template v-else-if="summary">
      <p role="status">
        <strong>{{ summary.current.conclusion }}</strong>
      </p>
      <p v-if="!summary.measured" class="notice">
        Uma simulação ou falha técnica sem julgamento não comprova a qualidade das respostas.
      </p>
      <p>Atual · {{ summary.current.recordedAt }} · MCP {{ summary.current.revision }}</p>
      <p v-if="summary.previous">
        Anterior · {{ summary.previous.recordedAt }} · MCP {{ summary.previous.revision }}
      </p>
      <dl>
        <div v-for="(value, label) in summary.current.values" :key="label">
          <dt>{{ label }}</dt>
          <dd>
            <strong>{{ value }}</strong>
          </dd>
          <dd v-if="summary.previous" class="field-help">
            Anterior · {{ summary.previous.values[label] }}
          </dd>
        </div>
      </dl>
      <p v-if="summary.changes" role="status">
        {{ summary.current.values.Tentativas }} tentativas comparáveis · Regressões
        {{ summary.changes.regressions }} · Melhorias {{ summary.changes.improvements }} · Sem
        mudança {{ summary.changes.unchanged }}
      </p>
      <p v-else class="field-help">{{ summary.unavailable }}</p>
    </template>
  </details>
  <QualityCasesEditor
    :persona-base="personaBase"
    :api="api"
    :disabled="disabled"
    :confirm-discard="confirmDiscard"
    @lock="lockCases"
    @dirty="emit('dirty', $event)"
    @invalidate="clear"
  />
</template>

<style scoped>
.ai-quality dl {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
}
.ai-quality dl div {
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 0.875rem;
  border-radius: 10px;
  background: var(--panel-2);
  border: 1px solid var(--line-soft);
}
.ai-quality dd {
  margin: 0.25rem 0 0;
}
.ai-quality dd strong {
  font-size: 1.25rem;
}
</style>
