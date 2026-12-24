<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import {
  connectionStepCopy,
  enterCorrectAccountLabel,
  resultExplanation,
  resultHeading,
  type ConnectionPhase,
  type ConnectionSessionKind,
  type SourceAttemptRecord,
  type SourceConnectionContext,
  type SourceConnectionDraft,
  type SourceConnectionPreview,
  type SourceHolderCredentials,
} from "./source-connection";
import type { Source } from "./model";

const props = defineProps<{
  busy: boolean;
  invalidField: (field: string) => boolean;
  context: SourceConnectionContext;
  phase: ConnectionPhase;
  sessionKind: ConnectionSessionKind;
  attempt?: SourceAttemptRecord;
  preview?: SourceConnectionPreview;
  savedSource?: Source;
  canConfirm: boolean;
}>();
const draft = defineModel<SourceConnectionDraft>("draft", { required: true });
const holder = defineModel<SourceHolderCredentials>("holder", { required: true });
const emit = defineEmits<{
  preview: [];
  confirm: [];
  check: [];
  "open-existing": [source: Source];
  "switch-session": [kind: ConnectionSessionKind];
}>();

const steps = computed(() => connectionStepCopy(props.phase, props.context.accountLabel));
</script>

<template>
  <section class="source-connection" aria-labelledby="source-connection-title">
    <p class="eyebrow">
      Persona {{ context.personaName }} · conta esperada {{ context.accountLabel }}
    </p>
    <h3 id="source-connection-title">{{ resultHeading(phase, context.accountLabel) }}</h3>
    <p>{{ resultExplanation(phase) }}</p>
    <ol class="connection-flow">
      <li v-for="(step, index) in steps" :key="step.actor" :data-state="step.state">
        <span class="step" aria-hidden="true">{{ index + 1 }}</span>
        <div>
          <strong>{{ step.actor }}</strong>
          <em>{{ step.via }}</em>
        </div>
        <p>{{ step.text }}</p>
      </li>
    </ol>
    <p v-if="context.holderDistinct" class="field-help">
      O responsável da persona e o titular de {{ context.accountLabel }} usam sessões separadas.
      Trocar o contexto limpa as credenciais e descarta respostas antigas.
    </p>
    <div class="session-switch" role="group" aria-label="Sessão desta etapa">
      <button
        type="button"
        :aria-pressed="sessionKind === 'responsible'"
        :disabled="busy"
        @click="emit('switch-session', 'responsible')"
      >
        Responsável da persona
      </button>
      <button
        type="button"
        :aria-pressed="sessionKind === 'source_holder'"
        :disabled="busy"
        @click="emit('switch-session', 'source_holder')"
      >
        Titular de {{ context.accountLabel }}
      </button>
    </div>
    <dl class="source-facts">
      <div>
        <dt>Conta</dt>
        <dd>{{ context.accountLabel }}</dd>
      </div>
      <div>
        <dt>Agente</dt>
        <dd>{{ context.agentName }}</dd>
      </div>
      <div>
        <dt>Pedido</dt>
        <dd>{{ context.accessState === "approved" ? "Aprovado" : context.accessState }}</dd>
      </div>
    </dl>
    <p class="field-help">
      O identificador do agente já veio da seleção. Não é necessário copiá-lo. O Client da fonte não
      é preenchido por e-mail.
    </p>
    <form
      v-if="phase === 'holder_entry' && sessionKind === 'source_holder'"
      id="source-holder-credentials"
      aria-label="Entrada protegida do titular da fonte"
      @submit.prevent="emit('preview')"
    >
      <fieldset :disabled="busy">
        <label
          >Nome da base<input
            v-model="draft.name"
            data-error-field="sources:name"
            :aria-invalid="invalidField('name') || undefined"
            maxlength="200"
            required
        /></label>
        <label
          >Para que essa base será usada?<textarea
            v-model="draft.purpose"
            data-error-field="sources:purpose"
            :aria-invalid="invalidField('purpose') || undefined"
            maxlength="5000"
            required
          />
        </label>
        <label
          >Ambiente<select v-model="draft.environment" data-error-field="sources:environment">
            <option>desenvolvimento</option>
            <option>homologação</option>
            <option>produção</option>
          </select></label
        >
        <label
          >Motor<select v-model="draft.dialect" data-error-field="sources:dialect">
            <option value="mssql">SQL Server</option>
            <option value="postgres">PostgreSQL</option>
            <option value="sybase">SQL Anywhere</option>
          </select></label
        >
        <label
          >E-mail do titular da fonte<input
            v-model="holder.email"
            data-error-field="sources:email"
            type="email"
            autocomplete="off"
            required
        /></label>
        <label
          >Senha do titular da fonte<input
            v-model="holder.password"
            data-error-field="sources:password"
            type="password"
            autocomplete="off"
            required
        /></label>
        <label
          >Token técnico da base<input
            v-model="holder.clientToken"
            data-error-field="sources:clientToken"
            type="password"
            autocomplete="off"
            required
        /></label>
        <p>
          Login, senha e token técnico serão cifrados só para esta fonte. O token do vínculo
          Client–agente no hub não é exibido nem copiado para cá.
        </p>
        <button>Verificar acesso e identidade</button>
      </fieldset>
    </form>
    <p v-else-if="phase === 'holder_entry'" class="notice">
      Continue no navegador do titular de {{ context.accountLabel }} para informar o token técnico.
      Esta sessão do responsável não recebe os segredos.
    </p>
    <section v-if="phase === 'preview' && preview" aria-label="Prévia da fonte">
      <dl class="source-facts">
        <div>
          <dt>Conta</dt>
          <dd>{{ preview.summary.accountLabel }}</dd>
        </div>
        <div>
          <dt>Agente</dt>
          <dd>{{ preview.summary.agentName }}</dd>
        </div>
        <div>
          <dt>Banco</dt>
          <dd>{{ preview.summary.database }}</dd>
        </div>
        <div>
          <dt>Motor</dt>
          <dd>{{ preview.summary.dialect }}</dd>
        </div>
        <div>
          <dt>Ambiente</dt>
          <dd>{{ preview.summary.environment }}</dd>
        </div>
        <div>
          <dt>Finalidade</dt>
          <dd>{{ preview.summary.purpose }}</dd>
        </div>
      </dl>
      <div v-if="preview.similar.length">
        <h4>Cadastros semelhantes nesta persona</h4>
        <ul>
          <li v-for="item in preview.similar" :key="item.id">
            {{ item.name }} · {{ item.database }} · {{ item.environment }} · ID
            <code>{{ item.id }}</code>
          </li>
        </ul>
        <p>Nomes iguais não comprovam duplicidade. Compare identidade física, conta e vínculo.</p>
      </div>
      <button type="button" :disabled="busy || !canConfirm" @click="emit('confirm')">
        Confirmar cadastro
      </button>
    </section>
    <p v-if="phase === 'wrong_account'" class="error" role="alert">
      A conta autenticada
      {{ attempt?.authenticatedAccountLabel ? ` (${attempt.authenticatedAccountLabel})` : "" }}
      não é {{ context.accountLabel }}.
      <strong>{{ enterCorrectAccountLabel(context.accountLabel) }}</strong>
      sem trocar o responsável da persona.
    </p>
    <p v-if="phase === 'revoked'" class="error" role="alert">
      Uma revogação confirmada impede a gravação. Os dados informados foram descartados.
    </p>
    <p v-if="phase === 'waiting_decision'" class="notice" role="status">
      Acompanhe o mesmo pedido. Não envie outro e-mail.
    </p>
    <p v-if="phase === 'uncertain'" class="notice" role="status">
      A resposta do cadastro não chegou. Não reenvie.
    </p>
    <div class="connection-actions">
      <button v-if="phase === 'uncertain'" type="button" :disabled="busy" @click="emit('check')">
        Conferir resultado
      </button>
      <button
        v-if="phase === 'existing' && savedSource"
        type="button"
        :disabled="busy"
        @click="emit('open-existing', savedSource)"
      >
        Abrir base existente
      </button>
      <RouterLink
        v-if="phase === 'saved' && savedSource"
        :to="{ name: 'training' }"
        class="button-link"
      >
        Iniciar treinamento
      </RouterLink>
    </div>
    <p
      v-if="savedSource && (phase === 'saved' || phase === 'existing')"
      class="success"
      role="status"
    >
      Fonte {{ savedSource.name }} · ID <code>{{ savedSource.id }}</code>. Nenhuma publicação,
      autorização de consulta ou concessão a tokens decorre deste cadastro.
    </p>
  </section>
</template>

<style scoped>
.eyebrow {
  font-size: 0.75rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
  margin: 0 0 0.4rem;
}
.connection-flow {
  list-style: none;
  padding: 0;
  margin: 1rem 0;
}
.connection-flow li {
  display: grid;
  grid-template-columns: 27px 130px 1fr;
  gap: 10px;
  padding: 0.7rem 0;
  border-top: 1px solid var(--line);
}
.connection-flow .step {
  font-weight: 700;
  font-size: 0.8rem;
  background: var(--ok-soft, #e0f4ee);
  color: var(--ok-text, #006650);
  width: 26px;
  line-height: 26px;
  border-radius: 50%;
  text-align: center;
}
.connection-flow li[data-state="wait"] .step {
  background: var(--panel-2);
  color: var(--muted);
}
.connection-flow li[data-state="stop"] .step {
  background: var(--warn-soft, #ffead4);
  color: var(--warn-text, #923c13);
}
.connection-flow em {
  display: block;
  font-style: normal;
  color: var(--muted);
  font-size: 0.8rem;
}
.session-switch {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin: 0.75rem 0;
}
.session-switch button[aria-pressed="true"] {
  background: var(--accent);
  color: white;
  border-color: var(--accent);
}
.connection-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin: 1rem 0;
}
.button-link {
  display: inline-flex;
  align-items: center;
  padding: 0.45rem 0.9rem;
  border-radius: 999px;
  background: var(--accent);
  color: white;
  text-decoration: none;
  font-weight: 600;
}
@media (max-width: 560px) {
  .connection-flow li {
    grid-template-columns: 25px 1fr;
  }
  .connection-flow li p {
    grid-column: 2;
  }
}
</style>
