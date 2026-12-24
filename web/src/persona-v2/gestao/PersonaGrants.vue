<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { localExpiryInput } from "../token-validity";
import { createHttpGestaoPort, type GestaoJson } from "./adapter";
import type { AgentSummary, SessionAccount } from "./types";
import {
  eligibleAccounts,
  emptyScope,
  grantActions,
  grantLimit,
  MAX_ACCOUNT_GRANTS,
  validateScope,
  type AccountGrant,
  type Link,
  type PersonaToken,
  type GrantAction,
} from "./persona-grants";

const props = defineProps<{
  endpoint: string;
  accounts: readonly SessionAccount[];
  links: Link[];
  label: (clientId: string) => string;
  api: GestaoJson;
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
}>();
interface Definition {
  key: string;
  agentId: string;
  label: string;
  actionId: string;
  accountLinkId: string;
}
const catalog = ref<Definition[]>([]);
const tokens = ref<PersonaToken[]>();
const tokenId = ref("");
const linkId = ref("");
const scope = ref(emptyScope());
const agents = ref<AgentSummary[]>([]);
const listUnavailable = ref(false);
const reviewing = ref(false);
const revoking = ref("");
const status = ref("");
const needsRefresh = ref(false);
const writing = ref(false);
const selected = computed(() => tokens.value?.find((item) => item.id === tokenId.value));
const options = computed(() =>
  selected.value ? eligibleAccounts(props.links, props.accounts, selected.value) : [],
);
const target = computed(() => options.value.find((item) => item.link.id === linkId.value));
const definitions = computed(() => catalog.value.filter((c) => c.accountLinkId === linkId.value));
const candidates = computed(() =>
  definitions.value.filter((d) =>
    [...scope.value.selected, ...scope.value.manual.split(/[\s,;]+/u)].some(
      (id) => id.toLowerCase() === d.agentId,
    ),
  ),
);
watch(
  [candidates, () => scope.value.actions.includes("preparar_acao")],
  ([items, enabled]) => {
    scope.value.actionKeys = enabled
      ? scope.value.actionKeys.filter((key) => items.some((item) => item.key === key))
      : [];
  },
  { flush: "sync" },
);
const limit = computed(() => (selected.value ? grantLimit(selected.value, Date.now()) : NaN));
const maximum = computed(() =>
  Number.isFinite(limit.value) ? localExpiryInput(new Date(limit.value).toISOString()) : "",
);
const validation = computed(() =>
  selected.value ? validateScope(scope.value, selected.value, Date.now()) : undefined,
);
function accountName(grant: AccountGrant) {
  const link = props.links.find((item) => item.id === grant.accountLinkId);
  return link ? props.label(link.hubClientId) : "Vínculo indisponível";
}
function actionLabel(value: string) {
  return Object.hasOwn(grantActions, value)
    ? grantActions[value as GrantAction]
    : "Ação indisponível";
}
function clear() {
  reviewing.value = false;
  revoking.value = "";
  scope.value = emptyScope();
  listUnavailable.value = false;
  agents.value = [];
}
watch(
  [tokenId, () => props.accounts],
  () => {
    linkId.value = "";
    status.value = "";
    clear();
  },
  { flush: "sync" },
);
watch(
  target,
  async (choice, _, onCleanup) => {
    clear();
    if (!choice) return;
    let current = true;
    onCleanup(() => {
      current = false;
    });
    try {
      const items = await createHttpGestaoPort(props.api).listAgents(choice.account.accountRef);
      if (current) agents.value = items.filter((agent) => agent.catalogActive);
    } catch {
      if (current) listUnavailable.value = true;
    }
  },
  { flush: "sync" },
);
watch(
  () => scope.value.actions.includes("solicitar"),
  (enabled) => {
    if (!enabled)
      scope.value.actions = scope.value.actions.filter((item) => item !== "solicitar_ids_novos");
  },
);

async function read(restore = "") {
  tokenId.value = "";
  tokens.value = undefined;
  needsRefresh.value = true;
  const data = await props.api<{ tokens: PersonaToken[]; catalog?: Definition[] }>(props.endpoint);
  catalog.value = data.catalog ?? [];
  tokens.value = data.tokens;
  if (data.tokens.some((item) => item.id === restore)) tokenId.value = restore;
  needsRefresh.value = false;
}
async function save(grant?: AccountGrant) {
  const token = selected.value;
  if (!token || props.busy || writing.value || needsRefresh.value) return;
  const context = { tokenId: token.id, tokenVersion: token.version };
  let url = props.endpoint;
  let body: unknown;
  if (grant) {
    if (revoking.value !== grant.id || !token.grants.includes(grant)) return;
    url += "/" + encodeURIComponent(grant.id) + "/revogar";
    body = context;
  } else {
    const choice = target.value;
    if (!reviewing.value || !choice) return;
    const checked = validateScope(scope.value, token, Date.now());
    if (!checked.value) {
      status.value = checked.error;
      reviewing.value = false;
      return;
    }
    body = {
      ...context,
      ...checked.value,
      accountLinkId: choice.link.id,
      accountLinkVersion: choice.link.version,
      accountRef: choice.account.accountRef,
      attemptId: window.crypto.randomUUID(),
    };
  }
  writing.value = true;
  needsRefresh.value = true;
  tokenId.value = "";
  tokens.value = undefined;
  try {
    await props.run(async () => {
      await props.api(url, body);
      await read(token.id);
      status.value = grant ? "Permissão revogada." : "Permissão concedida.";
    });
  } finally {
    writing.value = false;
  }
}
</script>

<template>
  <section class="account-card" aria-labelledby="persona-grants-title">
    <h4 id="persona-grants-title">Permissões da IA por conta</h4>
    <p>
      Use o mesmo token da persona em várias contas. Cada conta tem agentes, ações e prazo próprios.
      A permissão não libera consultas SQL nem aprova acesso.
    </p>
    <button type="button" class="secondary" :disabled="busy || writing" @click="run(() => read())">
      {{ tokens || needsRefresh ? "Atualizar permissões" : "Gerenciar permissões dos tokens" }}
    </button>
    <p v-if="needsRefresh && !busy && !writing" class="notice" role="alert">
      Estado não confirmado. Atualize as permissões antes de continuar.
    </p>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="tokens && !tokens.length">Nenhum token disponível. Crie um em Tokens e conexões.</p>
    <label v-else-if="tokens"
      >Token da persona
      <select v-model="tokenId" :disabled="busy || writing">
        <option value="">Selecione o token</option>
        <option v-for="token in tokens" :key="token.id" :value="token.id">
          {{ token.name }} · {{ token.id }}
        </option>
      </select>
    </label>
    <template v-if="selected">
      <p v-if="!selected.grants.length">Este token ainda não tem permissões de gestão.</p>
      <article v-for="item in selected.grants" :key="item.id" class="account-card">
        <strong>{{ accountName(item) }}</strong>
        <span>Até {{ new Date(item.expiresAt).toLocaleString("pt-BR") }}</span>
        <ul>
          <li v-for="action in item.actions" :key="action">{{ actionLabel(action) }}</li>
        </ul>
        <details>
          <summary>Agentes selecionados ({{ item.agentIds.length }})</summary>
          <ul>
            <li v-for="id in item.agentIds" :key="id">{{ id }}</li>
          </ul>
        </details>
        <template v-if="revoking === item.id">
          <p>
            Revogar a permissão de {{ selected.name }} nesta conta? A conta também será retirada dos
            consentimentos de gestão deste token. As demais contas permanecem como estão.
          </p>
          <div class="access-actions">
            <button type="button" class="secondary" :disabled="busy" @click="revoking = ''">
              Cancelar
            </button>
            <button type="button" class="danger" :disabled="busy" @click="save(item)">
              Confirmar revogação
            </button>
          </div>
        </template>
        <button
          v-else
          type="button"
          class="secondary"
          :disabled="busy || !!revoking || !!linkId"
          @click="revoking = item.id"
        >
          Revogar permissão
        </button>
      </article>
      <p v-if="selected.grants.length >= MAX_ACCOUNT_GRANTS" role="status">
        Este token já tem {{ MAX_ACCOUNT_GRANTS }} contas autorizadas. Revogue uma permissão para
        incluir outra conta.
      </p>
      <p v-else-if="!options.length">
        Para incluir outra conta, autentique e vincule a conta à persona. Para alterar permissões
        existentes, revogue e conceda novamente.
      </p>
      <label v-else
        >Conta para nova permissão
        <select v-model="linkId" :disabled="busy || !!revoking || reviewing">
          <option value="">Selecione uma conta vinculada</option>
          <option v-for="{ link } in options" :key="link.id" :value="link.id">
            {{ label(link.hubClientId) }}
          </option>
        </select>
      </label>
      <template v-if="target">
        <template v-if="!reviewing">
          <fieldset :disabled="busy">
            <legend>Ações autorizadas</legend>
            <label
              v-for="(text, action) in grantActions"
              v-show="action !== 'preparar_acao' || definitions.length"
              :key="action"
              class="check"
            >
              <input
                v-model="scope.actions"
                type="checkbox"
                :value="action"
                :disabled="action === 'solicitar_ids_novos' && !scope.actions.includes('solicitar')"
              />
              {{ text }}
            </label>
          </fieldset>
          <fieldset :disabled="busy">
            <legend>Agentes desta conta</legend>
            <p v-if="listUnavailable" role="status">
              Lista indisponível. Confira os IDs antes de informar manualmente.
            </p>
            <div v-if="agents.length" class="grant-agents">
              <label v-for="agent in agents" :key="agent.agentId" class="check">
                <input v-model="scope.selected" type="checkbox" :value="agent.agentId" />
                {{ agent.displayName }} · {{ agent.agentId }}
              </label>
            </div>
            <label
              >Outros IDs de agentes (um UUID por linha)
              <textarea v-model="scope.manual" rows="2" maxlength="3900" spellcheck="false" />
            </label>
          </fieldset>
          <label
            >Validade da permissão (horário local)
            <input v-model="scope.deadline" type="datetime-local" :max="maximum" :disabled="busy" />
          </label>
          <fieldset v-if="scope.actions.includes('preparar_acao')" :disabled="busy">
            <legend>Definições autorizadas para revisão</legend>
            <p>
              A IA só envia uma referência. A execução exige validação da credencial e confirmação
              no navegador.
            </p>
            <p v-if="!candidates.length">Selecione um agente com ações publicadas.</p>
            <label v-for="item in candidates" :key="item.key" class="check"
              ><input v-model="scope.actionKeys" type="checkbox" :value="item.key" />{{
                item.label
              }}
              · {{ item.actionId }} · {{ item.agentId }}</label
            >
          </fieldset>
          <p v-if="validation?.error" role="status">{{ validation.error }}</p>
          <button type="button" :disabled="busy || !validation?.value" @click="reviewing = true">
            Revisar permissão
          </button>
        </template>
        <template v-else-if="validation?.value">
          <h5>
            Confirmar permissão para {{ selected.name }} em {{ label(target.link.hubClientId) }}
          </h5>
          <p>Até {{ new Date(validation.value.expiresAt).toLocaleString("pt-BR") }}</p>
          <ul>
            <li v-for="action in validation.value.actions" :key="action">
              {{ actionLabel(action) }}
            </li>
          </ul>
          <ul>
            <li v-for="id in validation.value.agentIds" :key="id">{{ id }}</li>
            <li
              v-for="item in candidates.filter((d) => scope.actionKeys.includes(d.key))"
              :key="item.key"
            >
              {{ item.label }} · {{ item.actionId }} · {{ item.agentId }}
            </li>
          </ul>
          <div class="access-actions">
            <button type="button" class="secondary" :disabled="busy" @click="reviewing = false">
              Voltar
            </button>
            <button type="button" :disabled="busy" @click="save()">Confirmar permissão</button>
          </div>
        </template>
        <button type="button" class="secondary" :disabled="busy" @click="linkId = ''">
          Cancelar permissão
        </button>
      </template>
    </template>
  </section>
</template>
<style scoped>
.account-card,
fieldset,
select {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.grant-agents {
  max-height: 18rem;
  overflow: auto;
}
</style>
