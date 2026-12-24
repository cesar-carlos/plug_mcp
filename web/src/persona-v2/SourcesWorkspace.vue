<script setup lang="ts">
import { computed } from "vue";
import { lazyPanel } from "./lazy-panel";
import UiIcon from "./UiIcon.vue";
import ListSearch from "./ListSearch.vue";
import SourceLifecycle from "./SourceLifecycle.vue";
import SourceConnectionAssistant from "./SourceConnectionAssistant.vue";
import SourceRegistrationForm from "./SourceRegistrationForm.vue";
import SourceSettings from "./SourceSettings.vue";
import { sourceLinkStatus } from "./console-status";
import type { Draft, Source } from "./model";
import type { SourceForm } from "./source-form";
import type {
  ConnectionPhase,
  ConnectionSessionKind,
  SourceAttemptRecord,
  SourceConnectionContext,
  SourceConnectionDraft,
  SourceConnectionPreview,
  SourceHolderCredentials,
} from "./source-connection";

const SourceKnowledgeWorkspace = lazyPanel(() => import("./SourceKnowledgeWorkspace.vue"));

const props = defineProps<{
  drafts: Draft[];
  sources: Source[];
  matchingSources: Source[];
  highlightedSourceId: string;
  busy: boolean;
  invalidField: (field: string) => boolean;
  replacementName?: string;
  sourceFormVersions: Record<string, number>;
  personaId: string;
  sourceKnowledgeKey: number;
  api: <T>(url: string, body?: unknown) => Promise<T>;
  base: string;
  confirmDiscard: () => Promise<boolean>;
  active: boolean;
  connectionContext?: SourceConnectionContext;
  connectionPhase?: ConnectionPhase;
  connectionSessionKind?: ConnectionSessionKind;
  connectionAttempt?: SourceAttemptRecord;
  connectionPreview?: SourceConnectionPreview;
  connectionSavedSource?: Source;
  connectionCanConfirm?: boolean;
}>();
const sourceNames = computed(() => {
  const counts = new Map<string, number>();
  for (const source of props.sources) {
    const name = source.name.trim().toLocaleLowerCase("pt-BR");
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
});
const trainings = computed(() => {
  const bySource = new Map<string, Draft[]>();
  for (const draft of props.drafts) {
    if (draft.kind !== "consulta" && draft.kind !== "operacao_sql") continue;
    const id = draft.training?.sourceId;
    if (!id) continue;
    if (!bySource.has(id)) bySource.set(id, []);
    bySource.get(id)?.push(draft);
  }
  return bySource;
});
const sourceSearch = defineModel<string>("sourceSearch", { required: true });
const sourceForm = defineModel<SourceForm>("form", { required: true });
const replacementConfirmed = defineModel<boolean>("replacementConfirmed", { required: true });
const sourceOpen = defineModel<boolean>("sourceOpen", { required: true });
const connectionDraft = defineModel<SourceConnectionDraft>("connectionDraft");
const connectionHolder = defineModel<SourceHolderCredentials>("connectionHolder");
const emit = defineEmits<{
  save: [sourceId: string, input: unknown];
  rotate: [sourceId: string, input: unknown];
  dirty: [sourceId: string, value: boolean];
  lifecycleDirty: [sourceId: string, value: boolean];
  reload: [sourceId: string];
  state: [sourceId: string, active: boolean, input: unknown];
  replace: [source: Source];
  delete: [sourceId: string, input: unknown];
  submit: [];
  cancel: [];
  knowledgeDirty: [value: boolean];
  lock: [value: boolean];
  preview: [];
  confirm: [];
  check: [];
  "open-existing": [source: Source];
  "switch-session": [kind: ConnectionSessionKind];
}>();
const showAssistant = computed(
  () => !!props.connectionContext && !props.replacementName && !!connectionDraft.value,
);
</script>
<template>
  <section class="sources-workspace">
    <div class="sources-header">
      <h2>Bases conectadas</h2>
      <details
        class="new-source"
        :open="sourceOpen"
        @toggle="sourceOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary>
          <UiIcon :name="sourceOpen ? 'close' : 'plus'" />
          {{ replacementName ? `Substituir base ${replacementName}` : "Adicionar uma base" }}
        </summary>
        <SourceConnectionAssistant
          v-if="showAssistant && connectionContext && connectionDraft && connectionHolder"
          v-model:draft="connectionDraft"
          v-model:holder="connectionHolder"
          :busy="busy"
          :invalid-field="invalidField"
          :context="connectionContext"
          :phase="connectionPhase ?? 'holder_entry'"
          :session-kind="connectionSessionKind ?? 'responsible'"
          :attempt="connectionAttempt"
          :preview="connectionPreview"
          :saved-source="connectionSavedSource"
          :can-confirm="!!connectionCanConfirm"
          @preview="emit('preview')"
          @confirm="emit('confirm')"
          @check="emit('check')"
          @open-existing="emit('open-existing', $event)"
          @switch-session="emit('switch-session', $event)"
        />
        <SourceRegistrationForm
          v-else
          v-model:form="sourceForm"
          v-model:replacement-confirmed="replacementConfirmed"
          :busy="busy"
          :invalid-field="invalidField"
          :replacement-name="replacementName"
          :bound-agent="
            connectionContext
              ? { id: connectionContext.agentId, name: connectionContext.agentName }
              : undefined
          "
          @submit="emit('submit')"
          @cancel="emit('cancel')"
        />
      </details>
    </div>
    <p v-if="sources.length" class="field-help">
      Os treinamentos de consulta e operação SQL usam o ID da base. Renomear mantém o vínculo.
      Substituir exige novo treinamento.
    </p>
    <ListSearch
      v-if="sources.length"
      v-model="sourceSearch"
      label="Buscar bases"
      placeholder="Nome, banco, ambiente, motor, finalidade ou ID"
      :empty-hint="
        sourceSearch.includes('@')
          ? 'Nenhum resultado. O e-mail de acesso não faz parte da busca. Use o nome do banco ou o ID. Clique em Limpar busca para ver todas as bases.'
          : undefined
      "
      :matches="matchingSources.length"
      :total="sources.length"
    />
    <div v-if="!sources.length && !busy" class="empty-context">
      <strong>Nenhuma base conectada.</strong>
      <p>Cadastre a primeira base desta persona.</p>
    </div>

    <ul class="source-list">
      <li
        v-for="s in sources"
        v-show="matchingSources.includes(s)"
        :id="`source-${s.id}`"
        :key="s.id"
        :class="{ notice: highlightedSourceId === s.id }"
        tabindex="-1"
      >
        <div class="source-title">
          <strong>{{ s.name }}</strong>
          <span>{{ s.environment }}</span>
          <span>{{ s.dialect }}</span>
          <small :class="{ connected: s.active && !s.replacedBySourceId }">{{
            sourceLinkStatus(s)
          }}</small>
        </div>
        <p
          v-if="(sourceNames.get(s.name.trim().toLocaleLowerCase('pt-BR')) ?? 0) > 1"
          class="duplicate"
        >
          Há outros cadastros com este nome. Confira o ID e os treinamentos antes de escolher.
        </p>
        <dl class="source-facts">
          <div>
            <dt>Banco</dt>
            <dd>{{ s.database }}</dd>
          </div>
          <div>
            <dt>Finalidade</dt>
            <dd>{{ s.purpose }}</dd>
          </div>
          <div class="source-id">
            <dt>ID da base</dt>
            <dd>
              <code>{{ s.id }}</code>
            </dd>
          </div>
        </dl>
        <p v-if="s.identityVerifiedAt">
          Identidade conferida em {{ new Date(s.identityVerifiedAt).toLocaleString() }}
        </p>
        <details v-if="trainings.has(s.id)">
          <summary>
            Treinamentos vinculados ({{ trainings.get(s.id)?.length }}) · Exclusão bloqueada
          </summary>
          <ul>
            <li v-for="draft in trainings.get(s.id)" :key="draft.id">
              <strong>{{ draft.name }}</strong> ·
              {{ draft.kind === "consulta" ? "Consulta" : "Operação SQL" }} · revisão
              {{ draft.revision }}
            </li>
          </ul>
          <p>
            Estes rascunhos usam o ID desta base. Suspender preserva o treinamento e interrompe o
            uso das publicações dependentes.
          </p>
        </details>
        <p v-else>
          Nenhum treinamento direto nos rascunhos atuais. Outros vínculos podem impedir a exclusão.
        </p>
        <SourceSettings
          :key="`${s.id}:${sourceFormVersions[s.id] ?? 0}`"
          :source="s"
          :busy="busy"
          :base="base"
          :api="api"
          @lock="emit('lock', $event)"
          @save="emit('save', s.id, $event)"
          @rotate="emit('rotate', s.id, $event)"
          @dirty="emit('dirty', s.id, $event)"
          @reload="emit('reload', s.id)"
        />
        <SourceLifecycle
          :key="`lifecycle:${s.id}:${sourceFormVersions[s.id] ?? 0}`"
          :source="s"
          :busy="busy"
          :base="base"
          :api="api"
          :training-count="trainings.get(s.id)?.length ?? 0"
          @lock="emit('lock', $event)"
          @state="(active, input) => emit('state', s.id, active, input)"
          @replace="emit('replace', s)"
          @delete="emit('delete', s.id, $event)"
          @reload="emit('reload', s.id)"
          @dirty="emit('lifecycleDirty', s.id, $event)"
        />
      </li>
    </ul>
    <details class="source-help">
      <summary>Cadastrei uma base duplicada. Como remover?</summary>
      <p>
        Compare o banco, o ambiente e o identificador dos cadastros. Nomes iguais não comprovam
        duplicação. Renomear preserva o treinamento, mas suspende as publicações dependentes até
        nova revisão e publicação.
      </p>
      <p>
        Use “Excluir cadastro” apenas no registro sem dependências. A ação remove o cadastro e a
        credencial no plug_mcp. O banco externo não será apagado. A auditoria é preservada.
      </p>
      <p>
        Se houver treinamento, suspenda a base para interromper o uso e preservar os vínculos.
        Substituir cria um cadastro com outro ID, sem transferir treinamentos ou permissões.
      </p>
    </details>
    <div v-show="matchingSources.length > 0">
      <SourceKnowledgeWorkspace
        v-if="sources.length && active"
        :key="`source-erp:${personaId}:${sourceKnowledgeKey}`"
        :sources="sources"
        :initial-source-id="highlightedSourceId"
        :persona-base="base"
        :api="api"
        :disabled="busy"
        :confirm-discard="confirmDiscard"
        registration
        @dirty="emit('knowledgeDirty', $event)"
        @lock="emit('lock', $event)"
      />
    </div>
  </section>
</template>

<style scoped>
.source-list {
  list-style: none;
  padding: 0;
}
.source-list > li {
  border: 1px solid var(--line);
  border-radius: 0.75rem;
  padding: 1rem;
  margin-block: 1rem;
  overflow-wrap: anywhere;
}
.source-title small {
  margin-left: auto;
  font-weight: 600;
  color: var(--muted);
}
.source-title small.connected {
  color: var(--ok-text);
}
.source-list > li > p.duplicate {
  color: var(--warn-text);
  margin: 0.65rem 0;
}
.source-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(0, 2fr);
  gap: 0.75rem;
  background: var(--panel-2);
  border-radius: 0.6rem;
  padding: 0.8rem;
  margin: 0.75rem 0;
}
.source-facts dt {
  color: var(--muted);
  font-size: 0.8rem;
}
.source-facts dd {
  margin: 0.25rem 0 0;
  font-weight: 600;
}
.source-id {
  min-width: 0;
}
.source-id code {
  user-select: all;
  font-size: 0.9rem;
}
@media (max-width: 1050px) {
  .source-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .source-id {
    grid-column: 1 / -1;
  }
}
.source-help {
  margin-block: 1rem;
}
</style>
