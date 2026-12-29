<script setup lang="ts">
import { RouterLink } from "vue-router";
import ListSearch from "./ListSearch.vue";
import TrainingShortcuts from "./TrainingShortcuts.vue";
import PublicationReview from "./PublicationReview.vue";
import QueryTrainingForm from "./QueryTrainingForm.vue";
import DraftDiscoveryPanel from "./DraftDiscoveryPanel.vue";
import IndicatorDictionary from "./IndicatorDictionary.vue";
import { queryDraftStatus } from "./console-status";
import { lazyPanel } from "./lazy-panel";
import type { Draft, Preview, Publication, Source, Training } from "./model";

const QueryTestsPanel = lazyPanel(() => import("./QueryTestsPanel.vue"));
const SourceKnowledgeWorkspace = lazyPanel(() => import("./SourceKnowledgeWorkspace.vue"));
const FederationSkillEditor = lazyPanel(() => import("./FederationSkillEditor.vue"));
const ExternalSkillEditor = lazyPanel(() => import("./ExternalSkillEditor.vue"));
const OperationSkillEditor = lazyPanel(() => import("./OperationSkillEditor.vue"));

defineProps<{
  sources: Source[];
  queryDrafts: Draft[];
  matchingDrafts: Draft[];
  publications: Record<string, Publication>;
  invalidField: (field: string) => boolean;
  duplicateExamples: readonly [string, string][];
  dirty: boolean;
  queryCaseDirty: boolean;
  trainingKnowledgeDirty: boolean;
  busy: boolean;
  personaId: string;
  queryTestsKey: number;
  trainingKnowledgeKey: number;
  federationSkillKey: number;
  externalSkillKey: number;
  operationSkillKey: number;
  api: <T>(url: string, body?: unknown) => Promise<T>;
  base: string;
  confirmDiscard: () => Promise<boolean>;
}>();
const skillSearch = defineModel<string>("skillSearch", { required: true });
const draftId = defineModel<string>("draftId", { required: true });
const training = defineModel<Training>("training", { required: true });
const name = defineModel<string>("name", { required: true });
const slug = defineModel<string>("slug", { required: true });
const revision = defineModel<number>("revision", { required: true });
const reviewDate = defineModel<string>("reviewDate", { required: true });
const preview = defineModel<Preview | undefined>("preview", { required: true });
const confirmed = defineModel<boolean>("confirmed", { required: true });
const emit = defineEmits<{
  editDraft: [event: Event];
  reloadTraining: [];
  save: [];
  changeSource: [event: Event];
  preview: [];
  publish: [];
  queryCaseDirty: [value: boolean];
  trainingKnowledgeDirty: [value: boolean];
  federationDirty: [value: boolean];
  externalDirty: [value: boolean];
  operationDirty: [value: boolean];
  lock: [value: boolean];
  changed: [];
  panelMounted: [panel: "operation" | "external" | "federation" | "knowledge" | "cases"];
  revisionSaved: [revision: number];
}>();

const editors = [
  ["federation", "Cruzamentos"],
  ["external", "Skills externas"],
  ["operation", "Operações SQL"],
] as const;
</script>
<template>
  <section v-if="sources.length">
    <div class="training-header">
      <h2>Treinar consultas</h2>
      <details class="other-training">
        <summary>Outros treinamentos</summary>
        <TrainingShortcuts label="Outros editores" :sections="editors" />
      </details>
    </div>
    <details class="training-help">
      <summary>Como preparar uma consulta</summary>
      <p>
        Escolha a base, descreva o objetivo e revise a estrutura e os termos do negócio. O SQL
        principal define o modelo desta skill. Cadastre exemplos, parâmetros, regras e testes antes
        de publicar.
      </p>
      <p>
        O treinamento pertence a esta persona e à fonte escolhida. Versões compartilhadas só se
        aplicam após adoção. A base técnica comum orienta SQL e API.
      </p>
    </details>
    <fieldset :disabled="busy">
      <ListSearch
        v-if="queryDrafts.length"
        v-model="skillSearch"
        label="Buscar skills de consulta"
        :matches="matchingDrafts.length"
        :total="queryDrafts.length"
      />
      <p v-if="!queryDrafts.length && !busy" class="field-help">
        Nenhuma consulta treinada. Salve a primeira como rascunho e revise antes de publicar.
      </p>
      <div class="draft-picker">
        <label
          >Editar treinamento<select :value="draftId" @change="emit('editDraft', $event)">
            <option value="">Novo treinamento</option>
            <option
              v-for="d in queryDrafts.filter((d) => d.id === draftId || matchingDrafts.includes(d))"
              :key="d.id"
              :value="d.id"
            >
              {{ d.name }} ·
              {{ queryDraftStatus(d, publications[d.id]) }}
            </option>
          </select></label
        >
        <button
          type="button"
          class="secondary"
          :disabled="!draftId"
          @click="emit('reloadTraining')"
        >
          Recarregar treinamento
        </button>
      </div>
      <p v-if="!draftId && !busy" class="field-help">
        Selecione um treinamento salvo ou salve um rascunho para abrir o simulador de perguntas e o
        dicionário de indicadores.
      </p>
      <IndicatorDictionary
        v-if="draftId"
        :key="`indicators:${personaId}:${draftId}:${revision}`"
        v-model:training="training"
        :root="`${base}/skills/${draftId}`"
        :revision="revision"
        :api="api"
        :disabled="busy || dirty || queryCaseDirty || trainingKnowledgeDirty"
      />
      <DraftDiscoveryPanel
        v-if="draftId"
        :key="`${personaId}:${draftId}:${revision}`"
        :root="`${base}/skills/${draftId}`"
        :revision="revision"
        :publication-id="publications[draftId]?.id ?? null"
        :api="api"
        :disabled="busy || dirty || queryCaseDirty || trainingKnowledgeDirty"
      />
      <QueryTrainingForm
        v-model:training="training"
        v-model:name="name"
        v-model:slug="slug"
        :draft-id="draftId"
        :sources="sources"
        :invalid-field="invalidField"
        :duplicate-examples="duplicateExamples"
        :disabled="queryCaseDirty"
        :dirty="dirty"
        @save="emit('save')"
        @change-source="emit('changeSource', $event)"
      />
      <SourceKnowledgeWorkspace
        v-if="training.sourceId"
        :key="`training:${personaId}:${trainingKnowledgeKey}`"
        :sources="sources"
        :persona-base="base"
        :api="api"
        :disabled="busy || queryCaseDirty"
        :confirm-discard="confirmDiscard"
        :training="training"
        @vue:mounted="emit('panelMounted', 'knowledge')"
        @training="training = $event"
        @dirty="emit('trainingKnowledgeDirty', $event)"
        @lock="emit('lock', $event)"
      />
      <QueryTestsPanel
        v-if="draftId"
        :key="`${personaId}:${draftId}:${queryTestsKey}`"
        :root="`${base}/skills/${draftId}`"
        :revision="revision"
        :training="training"
        :confirm-discard="confirmDiscard"
        :api="api"
        :disabled="busy || dirty || trainingKnowledgeDirty"
        @vue:mounted="emit('panelMounted', 'cases')"
        @dirty="emit('queryCaseDirty', $event)"
        @lock="emit('lock', $event)"
        @saved="emit('revisionSaved', $event)"
      />
      <p v-if="trainingKnowledgeDirty" class="notice">
        Conclua a inspeção e aplique a seleção compartilhada, ou descarte as alterações antes de
        revisar a publicação.
      </p>
      <label
        >Prazo de revisão da publicação<input v-model="reviewDate" type="datetime-local"
      /></label>
      <button
        :disabled="!draftId || dirty || queryCaseDirty || trainingKnowledgeDirty"
        @click="emit('preview')"
      >
        Revisar publicação
      </button>
      <div v-if="preview">
        <h3>Revisão {{ preview.revision }}</h3>
        <p>Próxima revisão: {{ new Date(preview.reviewDueAt).toLocaleString() }}</p>
        <p>Validade: {{ new Date(preview.expiresAt).toLocaleString() }}</p>
        <p v-for="warning in preview.warnings" :key="warning" class="notice">
          {{
            warning === "SEM_CASOS_DE_TESTE"
              ? "Esta consulta ainda não possui casos de teste cadastrados."
              : warning
          }}
        </p>
        <PublicationReview :preview="preview" />
        <details>
          <summary>Ver pacote e alterações de permissões</summary>
          <pre>{{ JSON.stringify(preview, null, 2) }}</pre>
        </details>
        <label class="check"
          ><input v-model="confirmed" type="checkbox" />Revisei o SQL, a estrutura e as regras deste
          pacote.</label
        ><button :disabled="!confirmed || dirty" @click="emit('publish')">
          Confirmar publicação
        </button>
      </div>
    </fieldset>
  </section>
  <p v-else-if="!busy" class="notice">
    Para usar o simulador de perguntas e o dicionário de indicadores, conecte uma base e salve um
    rascunho de consulta.
    <RouterLink :to="{ name: 'sources', query: { abrir: 'cadastro' } }"
      >Conectar primeira base</RouterLink
    >. Para treinar ações e consultas externas, use uma integração no formulário abaixo.
  </p>
  <div v-if="sources.length" id="training-federation" tabindex="-1">
    <FederationSkillEditor
      :key="`federation-skill:${personaId}:${federationSkillKey}`"
      :base="base"
      :sources="sources"
      :api="api"
      :disabled="busy"
      :confirm-discard="confirmDiscard"
      @vue:mounted="emit('panelMounted', 'federation')"
      @dirty="emit('federationDirty', $event)"
      @lock="emit('lock', $event)"
      @changed="emit('changed')"
    />
  </div>
  <div id="training-external" tabindex="-1">
    <ExternalSkillEditor
      :key="`external-skill:${personaId}:${externalSkillKey}`"
      :base="base"
      :api="api"
      :disabled="busy"
      :confirm-discard="confirmDiscard"
      @vue:mounted="emit('panelMounted', 'external')"
      @dirty="emit('externalDirty', $event)"
      @lock="emit('lock', $event)"
      @changed="emit('changed')"
    />
  </div>
  <div v-if="sources.length" id="training-operation" tabindex="-1">
    <OperationSkillEditor
      :key="`operation-skill:${personaId}:${operationSkillKey}`"
      :base="base"
      :sources="sources"
      :api="api"
      :disabled="busy"
      :confirm-discard="confirmDiscard"
      @vue:mounted="emit('panelMounted', 'operation')"
      @dirty="emit('operationDirty', $event)"
      @lock="emit('lock', $event)"
      @changed="emit('changed')"
    />
  </div>
</template>
