<script setup lang="ts">
import { useAIQuality, type AIQualityProps } from "./use-ai-quality";

const props = defineProps<AIQualityProps>();
const { summary, error, pending, load, clear } = useAIQuality(props);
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
      Nenhuma rodada compatível disponível para esta persona.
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
}
.ai-quality dd {
  margin: 0.25rem 0 0;
}
.ai-quality dd strong {
  font-size: 1.25rem;
}
</style>
