<script setup lang="ts">
import { validClientActions, onlyClientRecords } from "./owner-token-reduction";
import { computed, toRef, watch } from "vue";
import {
  GESTAO_ACTION_LABELS,
  LOST_SECRET_GUIDANCE,
  OAUTH_INVALIDATION_WARNING,
  OMITTED_SELECTION_IS_ZERO,
  PERMISSION_SURFACE_COPY,
  W03_GESTAO_PERMISSIONS_MOUNT,
  W03_PERSONA_PERMISSIONS_MOUNT,
  offeredActions,
  offeredAgentIds,
  type GestaoAction,
  type GestaoActorRole,
  type GestaoPermissionProfile,
} from "./gestao-permissions";

import { useGestaoPermissions, type GestaoPermissionClient } from "./use-gestao-permissions";

const props = defineProps<{
  profile: GestaoPermissionProfile;
  role: GestaoActorRole;
  sessionKey: string;
  busy: boolean;
  client: GestaoPermissionClient;
  readOnly?: boolean;
  prepareDecision?: boolean;
  run?: (action: () => Promise<void>, form?: string) => Promise<void>;
}>();
const emit = defineEmits<{
  dirty: [value: boolean];
  lock: [value: boolean];
  issued: [secret: string];
}>();
const profile = toRef(props, "profile");
const role = toRef(props, "role");
const sessionKey = toRef(props, "sessionKey");

async function runWrite(action: () => Promise<void>): Promise<void> {
  const execute = props.run ?? (async (next: () => Promise<void>): Promise<void> => next());
  await execute(action, "gestao-permissions");
}

const {
  state,
  dirty,
  offered,
  preview,
  size,
  canSubmit,
  toggleAccount,
  toggleAction,
  toggleAgent,
  toggleNewIds,
  issue,
  rotate,
  inspectLost,
  revokeConnection,
} = useGestaoPermissions(props.client, runWrite, profile, role, sessionKey);
const mountId = computed(() =>
  props.profile === "gestao" ? W03_GESTAO_PERMISSIONS_MOUNT : W03_PERSONA_PERMISSIONS_MOUNT,
);
const validScope = computed(
  () =>
    !props.readOnly ||
    (state.tokenName.trim().length > 0 &&
      !state.tokenNoExpiry &&
      Number.isInteger(state.tokenDays) &&
      state.tokenDays >= 1 &&
      state.tokenDays <= 3650 &&
      state.drafts.some(
        (item) =>
          item.selected &&
          (item.agentIds.length >= 1 || onlyClientRecords(item.actions)) &&
          item.agentIds.length <= 100 &&
          item.actions.length > 0 &&
          validClientActions(item.actions) &&
          (!item.actions.includes("preparar_decisao") || item.actions.includes("consultar")),
      )),
);
watch(dirty, (value) => emit("dirty", value), { immediate: true });

function actionLabels(actions: readonly GestaoAction[]): string {
  return actions.map((item) => GESTAO_ACTION_LABELS[item]).join(", ");
}

async function issueAndPresent(): Promise<void> {
  if (!validScope.value || props.busy) return;
  await issue();
  presentOnce();
}

function presentOnce(): void {
  const secret = state.secret.secret;
  if (secret) {
    state.secret = { ...state.secret, secret: null, revealed: false };
    emit("issued", secret);
  }
}

async function rotateAndPresent(): Promise<void> {
  await rotate();
  presentOnce();
}
</script>

<template>
  <section
    :id="mountId"
    class="access-card gestao-permissions"
    aria-labelledby="gestao-permissions-title"
  >
    <h3 id="gestao-permissions-title">Permissões de gestão</h3>
    <p>{{ OMITTED_SELECTION_IS_ZERO }}</p>
    <p v-if="readOnly && prepareDecision">
      Escolha as ações da IA. Para pedidos e vínculos, selecione de 1 a 100 agentes próprios. Você
      revisa e confirma cada alteração no navegador.
    </p>
    <p v-else-if="readOnly">
      Acesso somente para leitura. Escolha uma ação. Para consultar agentes, pedidos ou vínculos,
      selecione de 1 a 100 agentes próprios. O token não pode aprovar pedidos.
    </p>
    <dl v-else class="source-facts">
      <div v-for="(copy, surface) in PERMISSION_SURFACE_COPY" :key="surface">
        <dt>{{ copy.title }}</dt>
        <dd>{{ copy.summary }}</dd>
      </div>
    </dl>
    <p v-if="profile === 'gestao'" class="field-help">
      Titular User entra sem persona. Este token não lista skills, fontes nem SQL.
    </p>
    <p v-else class="field-help">
      Autorizar conta não concede consulta publicada. Conceder fontes continua no editor de token da
      persona.
    </p>
    <p v-if="!readOnly" class="notice">{{ OAUTH_INVALIDATION_WARNING }}</p>
    <p v-if="state.unavailable" class="notice" role="status">{{ state.unavailable }}</p>

    <p v-if="state.error" role="alert">{{ state.error }}</p>

    <form class="gestao-bindings" @submit.prevent>
      <fieldset v-for="draft in state.drafts" :key="draft.grantId" class="permission-section">
        <legend>{{ draft.accountLabel }}</legend>
        <p class="field-help">
          Origem {{ draft.accountRef }} · revisão
          {{ offered.find((item) => item.grantId === draft.grantId)?.revision ?? "—" }}
        </p>
        <label>
          <input
            type="checkbox"
            :checked="draft.selected"
            :disabled="busy"
            :data-account-ref="draft.accountRef"
            @change="toggleAccount(draft.grantId, ($event.target as HTMLInputElement).checked)"
          />
          Autorizar {{ draft.accountLabel }}
        </label>
        <p v-if="!draft.selected" class="field-help">Nenhuma ação desta conta entra no envio.</p>
        <template v-else>
          <fieldset :disabled="busy">
            <legend>Ações</legend>
            <label
              v-for="action in offeredActions(
                offered.find((item) => item.grantId === draft.grantId),
              )"
              :key="action"
            >
              <input
                type="checkbox"
                :checked="draft.actions.includes(action)"
                @change="
                  toggleAction(draft.grantId, action, ($event.target as HTMLInputElement).checked)
                "
              />
              {{
                readOnly && action === "consultar"
                  ? "Listar solicitações recebidas"
                  : GESTAO_ACTION_LABELS[action]
              }}
            </label>
            <p
              v-if="
                readOnly &&
                draft.actions.includes('preparar_decisao') &&
                !draft.actions.includes('consultar')
              "
              class="notice"
              role="status"
            >
              Para preparar decisões, selecione também “Listar solicitações recebidas”.
            </p>
            <p
              v-if="
                readOnly &&
                draft.actions.some(
                  (a) => a.includes('cliente') && a !== 'listar_clientes_do_agente',
                )
              "
              class="notice"
            >
              As permissões de cadastro valem para todos os seus clientes, inclusive os que não têm
              vínculo com os agentes selecionados.
            </p>
            <p v-if="readOnly && !validClientActions(draft.actions)" class="notice" role="status">
              <span
                v-if="
                  draft.actions.includes('preparar_manutencao_cliente') &&
                  !draft.actions.includes('consultar_meu_cliente')
                "
                >Para preparar alterações de cadastro, selecione também “Consultar cadastro de
                cliente por ID”.</span
              >
              <span
                v-if="
                  draft.actions.includes('preparar_revogacao_acesso') &&
                  !draft.actions.includes('listar_clientes_do_agente')
                "
                >Para preparar uma revogação, selecione também “Listar clientes dos agentes
                selecionados”.</span
              >
            </p>
          </fieldset>
          <fieldset
            v-if="offeredAgentIds(offered.find((item) => item.grantId === draft.grantId)).length"
            :disabled="busy"
          >
            <legend>Agentes desta conta</legend>
            <label
              v-for="agentId in offeredAgentIds(
                offered.find((item) => item.grantId === draft.grantId),
              )"
              :key="agentId"
            >
              <input
                type="checkbox"
                :checked="draft.agentIds.includes(agentId)"
                :data-agent-id="agentId"
                @change="
                  toggleAgent(draft.grantId, agentId, ($event.target as HTMLInputElement).checked)
                "
              />
              {{ [client.agentLabel?.(agentId), agentId].filter(Boolean).join(" · ") }}
            </label>
          </fieldset>
          <p v-else-if="readOnly" role="status">
            Sem agentes ativos. Você pode autorizar apenas a gestão dos cadastros de clientes.
          </p>
          <label
            v-if="offered.find((item) => item.grantId === draft.grantId)?.newIds"
            class="check"
          >
            <input
              type="checkbox"
              :checked="draft.newIds"
              :disabled="busy"
              @change="toggleNewIds(draft.grantId, ($event.target as HTMLInputElement).checked)"
            />
            Permitir IDs novos nesta conta
          </label>
        </template>
      </fieldset>
    </form>

    <section aria-label="Escopo efetivo" class="permission-section">
      <h4>Escopo efetivo</h4>
      <p v-if="preview.every((item) => item.empty)" class="empty-context">
        Nenhuma conta autorizada.
      </p>
      <ul v-else>
        <li v-for="scope in preview" :key="scope.accountRef">
          <strong>{{ scope.accountLabel }}</strong>
          <span v-if="scope.empty"> — sem poder</span>
          <span v-else>
            —
            {{ actionLabels(scope.actions) || "sem ação" }}
            {{ scope.newIds ? "; IDs novos" : "" }}
          </span>
        </li>
      </ul>
    </section>

    <p role="status">Tamanho do envio: {{ size.percent }}% do limite.</p>
    <p v-if="size.exceeded" role="alert">{{ size.message }}</p>
    <label>
      Nome do token
      <input
        v-model="state.tokenName"
        :maxlength="readOnly ? 200 : undefined"
        :disabled="busy || state.secret.blockedUntilInspect"
      />
    </label>
    <label v-if="!readOnly" class="check">
      <input
        v-model="state.tokenNoExpiry"
        :disabled="busy || state.secret.blockedUntilInspect"
        type="checkbox"
      />
      Sem expiração (escolha explícita)
    </label>
    <label v-if="!state.tokenNoExpiry">
      Validade em dias
      <input
        v-model.number="state.tokenDays"
        type="number"
        min="1"
        max="3650"
        :disabled="busy || state.secret.blockedUntilInspect"
        required
      />
    </label>
    <p>
      <button type="button" :disabled="busy || !canSubmit || !validScope" @click="issueAndPresent">
        Emitir token de gestão
      </button>
      <button
        v-if="!readOnly"
        type="button"
        class="secondary"
        :disabled="busy || !canSubmit || !state.tokenId"
        @click="rotateAndPresent"
      >
        Rotacionar
      </button>
    </p>
    <section v-if="state.secret.lost" class="notice" role="alert">
      <p v-if="readOnly">
        Confira a lista de tokens cadastrados. Se o token foi criado e você perdeu o segredo,
        revogue-o antes de emitir outro.
      </p>
      <template v-else>
        <p>{{ LOST_SECRET_GUIDANCE }}</p>
        <button type="button" :disabled="busy" @click="inspectLost">Conferir estado</button>
      </template>
    </section>

    <section v-if="state.connections.length" aria-labelledby="gestao-connections-title">
      <h4 id="gestao-connections-title">Conexões de gestão</h4>
      <ul>
        <li v-for="row in state.connections" :key="row.connectionId">
          {{ row.label }} — {{ row.status }}
          <button
            v-if="row.status === 'vigente'"
            type="button"
            class="secondary"
            :disabled="busy"
            @click="revokeConnection(row.connectionId)"
          >
            Revogar só esta conexão
          </button>
        </li>
      </ul>
    </section>
  </section>
</template>
