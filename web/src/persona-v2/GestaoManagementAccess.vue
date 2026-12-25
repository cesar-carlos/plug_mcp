<script setup lang="ts">
import { nextTick, ref, watch, watchEffect } from "vue";
import AccessBearerSession from "./AccessBearerSession.vue";
import AccessTokenTabs from "./AccessTokenTabs.vue";
import GestaoPermissionsWorkspace from "./GestaoPermissionsWorkspace.vue";
import { ACCESS_TOKEN_TAB_SECTIONS, type AccessTokenTab } from "./access-workspace";
import type {
  GestaoPermissionClient,
  OwnerTokenSelection,
  OwnerTokenSummary,
} from "./use-gestao-permissions";
import OwnerOAuthConnections from "./gestao/OwnerOAuthConnections.vue";
import {
  validOwnerActions,
  hasDirectoryAccess,
  onlyClientRecords,
  canReduceToken,
  canRotateToken,
  ownerReadLabel,
  globalLabels,
  clientLabels,
  validReduction,
} from "./owner-token-reduction";

const props = defineProps<{
  active: boolean;
  busy: boolean;
  run: (action: () => Promise<void>, form?: string) => Promise<void>;
  client: GestaoPermissionClient;
  readOnly?: boolean;
  prepareDecision?: boolean;
  oauth?: boolean;
  administrator?: boolean;
  api: <T>(url: string, body?: unknown) => Promise<T>;
}>();
const emit = defineEmits<{
  dirty: [value: boolean];
  lock: [value: boolean];
  status: [value: string];
}>();

const extraAction = (key: string) =>
  Object.hasOwn(globalLabels, key) || Object.hasOwn(clientLabels, key);
const origin = window.location.origin;
const tokenTab = ref<AccessTokenTab>("new");
const secret = ref("");
const generated = ref(false);
const tokens = ref<readonly OwnerTokenSummary[]>([]);
const pending = ref("");
const rotation = ref<{ id: string; email: string; password: string; confirmed: boolean } | null>(
  null,
);
const rotationUnconfirmed = ref("");
const editing = ref<(OwnerTokenSelection & { tokenId: string }) | null>(null);
const needsRefresh = ref(false);
const directoryPending = ref("");
const now = ref(Date.now());
watchEffect((cleanup) => {
  if (tokenTab.value !== "list") return;
  const deadlines = tokens.value
    .flatMap((token) =>
      [token.directoryUntil, token.expiresAt].map((date) => (date ? Date.parse(date) : 0)),
    )
    .filter((time) => time > now.value);
  if (!deadlines.length) return;
  const timer = window.setTimeout(
    () => {
      now.value = Date.now();
    },
    Math.min(2_147_483_647, Math.max(1, Math.min(...deadlines) - Date.now())),
  );
  cleanup(() => window.clearTimeout(timer));
});
const authorized = (item: OwnerTokenSummary) =>
  !!item.directoryUntil && Date.parse(item.directoryUntil) > now.value;
async function authorizeDirectory(item: OwnerTokenSummary, enabled: boolean) {
  if (
    !props.administrator ||
    !props.readOnly ||
    props.busy ||
    editing.value ||
    pending.value ||
    rotation.value ||
    !tokens.value.includes(item) ||
    !item.authorizationVersion ||
    (enabled && (!canRotateToken(item) || directoryPending.value !== item.tokenId))
  )
    return;
  directoryPending.value = "";
  needsRefresh.value = true;
  tokens.value = [];
  await props.run(async () => {
    await props.api<{ directoryUntil: string | null }>(
      "/api/gestao/tokens/" + encodeURIComponent(item.tokenId) + "/diretorio",
      {
        expectedVersion: item.authorizationVersion,
        enabled,
      },
    );
    await refreshTokens();
    emit(
      "status",
      enabled
        ? "Consulta administrativa autorizada nesta sessão."
        : "Autorização administrativa encerrada.",
    );
  });
}
async function refreshTokens() {
  if (!props.client.listTokens) return;
  needsRefresh.value = true;
  tokens.value = await props.client.listTokens();
  now.value = Date.now();
  needsRefresh.value = false;
}
async function reload() {
  if (props.busy) return;
  directoryPending.value = "";
  rotation.value = null;
  editing.value = null;
  pending.value = "";
  tokens.value = [];
  await props.run(refreshTokens);
}
async function rotate(token: OwnerTokenSummary) {
  const draft = rotation.value;
  if (
    props.busy ||
    !props.readOnly ||
    !canRotateToken(token) ||
    draft?.id !== token.tokenId ||
    !draft.email.trim() ||
    !draft.password ||
    !draft.confirmed
  )
    return;
  const body = {
    expectedVersion: token.authorizationVersion,
    email: draft.email.trim(),
    password: draft.password,
    confirmed: true,
  };
  draft.password = "";
  rotation.value = null;
  secret.value = "";
  needsRefresh.value = true;
  tokens.value = [];
  rotationUnconfirmed.value = token.tokenId;
  try {
    await props.run(async () => {
      const result = await props.api<{ tokenId: string; bearer: string }>(
        "/api/gestao/tokens/" + encodeURIComponent(token.tokenId) + "/rotacionar",
        body,
      );
      if (result.tokenId !== token.tokenId || typeof result.bearer !== "string" || !result.bearer) {
        throw new Error("Não foi possível confirmar o novo segredo.");
      }
      rotationUnconfirmed.value = "";
      await presentSecret(result.bearer);
    });
  } finally {
    body.password = "";
  }
}
async function revoke() {
  const id = pending.value;
  pending.value = "";
  if (!id || !props.client.revokeToken || props.busy) return;
  secret.value = "";
  tokens.value = [];
  needsRefresh.value = true;
  await props.run(async () => {
    await props.client.revokeToken?.(id);
    await refreshTokens();
  });
}
function startReduction(item: OwnerTokenSummary) {
  editing.value = {
    tokenId: item.tokenId,
    actions: [...(item.actions ?? [])],
    agentIds: [...(item.agentIds ?? [])],
  };
}
async function reduce(item: OwnerTokenSummary) {
  const selection = editing.value;
  if (
    props.busy ||
    !props.readOnly ||
    !props.client.reduceToken ||
    selection?.tokenId !== item.tokenId ||
    !validReduction(item, selection)
  )
    return;
  editing.value = null;
  secret.value = "";
  tokens.value = [];
  needsRefresh.value = true;
  await props.run(async () => {
    await props.client.reduceToken?.(item, selection);
    await refreshTokens();
    emit("status", "Permissões reduzidas. O token e a validade continuam os mesmos.");
  });
}

async function presentSecret(value: string): Promise<void> {
  secret.value = value;
  if (!value) {
    return;
  }
  generated.value = true;
  await selectTokenTab("connect", "tab");
}

watch(secret, (value) => {
  if (!value) {
    generated.value = false;
  }
});

async function selectTokenTab(
  tab: AccessTokenTab,
  focus: "tab" | "panel" | "input" = "panel",
): Promise<void> {
  tokenTab.value = tab;
  directoryPending.value = "";
  rotation.value = null;
  pending.value = "";
  editing.value = null;
  if (tab === "list") await reload();
  await nextTick();
  if (focus === "input" || !props.active || tokenTab.value !== tab) {
    return;
  }
  const id = ACCESS_TOKEN_TAB_SECTIONS[tab];
  const panel = document.getElementById(id);
  const button = document.getElementById(`tab-${id}`);
  if (focus === "tab") {
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
    return;
  }
  panel?.focus({ preventScroll: true });
}
</script>

<template>
  <section class="access-page">
    <p>
      O proprietário entra sem persona. Autorizar uma conta e emitir um token de gestão são decisões
      distintas. Este token não lista skills, fontes nem SQL.
    </p>
    <p v-if="administrator && readOnly" class="field-help">
      Para criar uma conexão global, abra
      <RouterLink :to="{ name: 'gestao-global' }">Administração global</RouterLink>. Para autorizar
      a IA nesta sessão, abra Tokens cadastrados.
    </p>
    <p v-else-if="!administrator" class="field-help">
      As ferramentas globais da IA exigem uma sessão de administrador do Hub.
      <RouterLink :to="{ name: 'gestao-profile' }">Conferir meu acesso</RouterLink>
    </p>
    <AccessTokenTabs
      :selected="tokenTab"
      :hide-o-auth="readOnly && !oauth"
      @select="selectTokenTab"
    />

    <section
      v-show="tokenTab === 'new'"
      id="access-new-token"
      aria-labelledby="tab-access-new-token"
      role="tabpanel"
      tabindex="-1"
    >
      <GestaoPermissionsWorkspace
        profile="gestao"
        :read-only="readOnly"
        :prepare-decision="prepareDecision"
        role="user"
        session-key="gestao"
        :busy="busy"
        :run="run"
        :client="client"
        @dirty="emit('dirty', $event)"
        @lock="emit('lock', $event)"
        @issued="presentSecret"
      />
    </section>
    <section
      v-if="!readOnly || oauth"
      v-show="tokenTab === 'chatgpt'"
      id="access-chatgpt"
      aria-labelledby="tab-access-chatgpt"
      role="tabpanel"
      class="access-card"
      tabindex="-1"
    >
      <h3>Conexão administrativa com ChatGPT</h3>
      <p>
        Use uma conexão separada para o proprietário. Revise as permissões no navegador antes de
        autorizar o acesso. Nunca envie o token pelo chat.
      </p>
      <label
        >Endereço OAuth da gestão<input :value="origin + '/mcp/gestao/chatgpt'" readonly
      /></label>
      <ol v-if="oauth">
        <li>Crie um token de gestão para os agentes e ações necessários.</li>
        <li>Use o endereço acima para configurar uma conexão independente no aplicativo de IA.</li>
        <li>
          Confira o domínio desta página no navegador e informe o token apenas no formulário de
          autorização. Revise as ações e os agentes antes de confirmar.
        </li>
        <li v-if="prepareDecision">
          Para receber um link de revisão da IA, autorize a listagem de solicitações e a preparação
          de decisões no token e no consentimento desta conexão. Só você pode aprovar ou recusar
          pedidos no navegador.
        </li>
      </ol>
    </section>
    <section
      v-show="tokenTab === 'connections'"
      id="access-connections"
      aria-labelledby="tab-access-connections"
      role="tabpanel"
      class="access-card"
      tabindex="-1"
    >
      <OwnerOAuthConnections
        v-if="readOnly && tokenTab === 'connections'"
        :enabled="!!oauth"
        :api="api"
        :run="run"
        :busy="busy"
      />
      <h3>Conexão de gestão por token</h3>
      <label>Endereço MCP da gestão<input :value="origin + '/mcp/gestao'" readonly /></label>
      <p>
        Configure o token no campo de autenticação do aplicativo. Para encerrar o acesso do token e
        das conexões derivadas, revogue o token no cadastro.
      </p>
      <button type="button" class="secondary" :disabled="busy" @click="selectTokenTab('list')">
        Gerenciar tokens
      </button>
    </section>

    <section
      v-show="tokenTab === 'connect'"
      id="access-connect"
      aria-labelledby="tab-access-connect"
      role="tabpanel"
      class="access-card"
      tabindex="-1"
    >
      <AccessBearerSession
        v-model:bearer="secret"
        management
        :allow-rotation="readOnly"
        :disabled="busy"
        :generated="generated"
        @manage="selectTokenTab('list')"
        @create="selectTokenTab('new')"
        @status="emit('status', $event)"
      />
    </section>

    <section
      v-show="tokenTab === 'list'"
      id="access-token-list"
      aria-labelledby="tab-access-token-list"
      role="tabpanel"
      class="access-card"
      tabindex="-1"
    >
      <h3>Tokens de gestão</h3>
      <p v-if="rotationUnconfirmed && !busy" class="notice" role="status">
        Troca do segredo de {{ rotationUnconfirmed }} sem confirmação. Confira a versão na lista. O
        segredo não pode ser recuperado. Se necessário, faça uma nova troca explícita.
      </p>
      <button type="button" :disabled="busy" @click="reload">Atualizar lista</button>
      <p v-if="!busy && needsRefresh" role="alert">
        Atualize a lista para conferir o acesso atual antes de fazer outra alteração.
      </p>
      <p v-else-if="!busy && !tokens.length">Nenhum token disponível.</p>
      <article v-for="item in tokens" :key="item.tokenId" class="access-card">
        <strong>{{ item.name }}</strong>
        <p>{{ item.tokenId }}</p>
        <p v-if="readOnly && item.authorizationVersion">Versão {{ item.authorizationVersion }}</p>
        <template v-if="readOnly && editing?.tokenId !== item.tokenId">
          <p v-if="item.actions?.includes('listar_meus_agentes')">Listar meus agentes</p>
          <p v-if="item.actions?.includes('listar_solicitacoes_recebidas')">
            Listar solicitações recebidas
          </p>
          <p v-if="item.actions?.includes('preparar_decisao_de_acesso')">
            Preparar decisão de acesso para revisão no navegador
          </p>
          <p v-for="action in item.actions?.filter(extraAction)" :key="action">
            {{ ownerReadLabel(action) }}
          </p>
          <div
            v-if="administrator && hasDirectoryAccess(item.actions ?? []) && canRotateToken(item)"
          >
            <p class="field-help">
              Diretório, auditoria e dispositivos exigem autorização temporária do administrador por
              até 15 minutos. O acesso termina com esta sessão ou no prazo indicado. Encerrar ou
              renovar a autorização invalida os códigos de revisão anteriores.
            </p>
            <p v-if="item.directoryUntil && authorized(item)">
              Prazo desta autorização · {{ new Date(item.directoryUntil).toLocaleString("pt-BR") }}
            </p>
            <p v-else-if="item.directoryUntil" role="status">
              Autorização temporária expirada. Autorize novamente para usar a IA.
            </p>
            <fieldset :disabled="busy || !!editing || !!pending || !!rotation">
              <template v-if="directoryPending === item.tokenId">
                <p class="notice">
                  Permitir que a IA e as conexões autorizadas deste token usem as permissões acima
                  durante sua sessão? Confirme cada alteração separadamente no navegador.
                </p>
                <div class="access-actions">
                  <button type="button" @click="authorizeDirectory(item, true)">
                    Confirmar autorização temporária
                  </button>
                  <button type="button" class="secondary" @click="directoryPending = ''">
                    Cancelar
                  </button>
                </div>
              </template>
              <div v-else class="access-actions">
                <button type="button" class="secondary" @click="directoryPending = item.tokenId">
                  {{
                    authorized(item)
                      ? "Renovar autorização nesta sessão"
                      : "Autorizar IA nesta sessão"
                  }}
                </button>
                <button
                  v-if="authorized(item)"
                  type="button"
                  class="secondary destructive"
                  @click="authorizeDirectory(item, false)"
                >
                  Encerrar autorização temporária
                </button>
              </div>
            </fieldset>
          </div>
          <details v-if="item.agentIds?.length">
            <summary>Agentes autorizados ({{ item.agentIds.length }})</summary>
            <ul>
              <li v-for="id in item.agentIds" :key="id">
                {{ [client.agentLabel?.(id), id].filter(Boolean).join(" · ") }}
              </li>
            </ul>
          </details>
        </template>
        <p>
          {{
            item.revokedAt
              ? "Revogado"
              : item.expiresAt
                ? "Validade até " + new Date(item.expiresAt).toLocaleString("pt-BR")
                : "Sem vencimento"
          }}
        </p>
        <form v-if="editing && editing.tokenId === item.tokenId" @submit.prevent="reduce(item)">
          <p>
            Desmarque o que deseja remover. A alteração vale para todas as conexões deste token.
            Para recuperar o acesso removido, emita outro token.
          </p>
          <fieldset :disabled="busy">
            <legend>Ações permitidas à IA</legend>
            <label v-for="action in item.actions" :key="action" class="check">
              <input v-model="editing.actions" type="checkbox" :value="action" />
              {{ ownerReadLabel(action) }}
            </label>
          </fieldset>
          <fieldset :disabled="busy">
            <legend>Agentes que a IA poderá consultar</legend>
            <label v-for="id in item.agentIds" :key="id" class="check">
              <input v-model="editing.agentIds" type="checkbox" :value="id" />
              {{ [client.agentLabel?.(id), id].filter(Boolean).join(" · ") }}
            </label>
          </fieldset>
          <p role="status">
            <template
              v-if="
                !editing.actions.length ||
                (!editing.agentIds.length && !onlyClientRecords(editing.actions))
              "
            >
              Mantenha pelo menos uma ação e um agente. Para encerrar o acesso, revogue o token.
            </template>
            <template v-else-if="!validOwnerActions(editing.actions)">
              Mantenha a permissão de consulta correspondente ou retire a preparação da alteração.
            </template>
            <template v-else>
              Ações mantidas {{ editing.actions.length }} de {{ item.actions?.length }} · Agentes
              mantidos {{ editing.agentIds.length }} de {{ item.agentIds?.length }}
            </template>
          </p>
          <div class="access-actions">
            <button type="submit" :disabled="busy || !validReduction(item, editing)">
              Confirmar redução
            </button>
            <button type="button" class="secondary" :disabled="busy" @click="editing = null">
              Cancelar
            </button>
          </div>
        </form>
        <form v-else-if="rotation && rotation.id === item.tokenId" @submit.prevent="rotate(item)">
          <p>
            O novo segredo mantém as permissões e o prazo deste token. O segredo anterior e as
            conexões OAuth derivadas perderão o acesso.
          </p>
          <fieldset :disabled="busy">
            <legend>Confirme sua identidade de proprietário</legend>
            <label
              >E-mail do proprietário<input
                v-model="rotation.email"
                type="email"
                autocomplete="username"
                required
            /></label>
            <label
              >Senha do proprietário<input
                v-model="rotation.password"
                type="password"
                autocomplete="current-password"
                required
            /></label>
            <label class="check"
              ><input v-model="rotation.confirmed" type="checkbox" required />Entendo que preciso
              atualizar os aplicativos e autorizar novamente as conexões.</label
            >
          </fieldset>
          <div class="access-actions">
            <button type="button" class="secondary" :disabled="busy" @click="rotation = null">
              Cancelar
            </button>
            <button
              type="submit"
              :disabled="
                busy || !rotation.confirmed || !rotation.email.trim() || !rotation.password
              "
            >
              Confirmar troca
            </button>
          </div>
        </form>
        <template v-else-if="!item.revokedAt && client.revokeToken">
          <template v-if="pending === item.tokenId">
            <p>As conexões deste token também perderão acesso.</p>
            <button type="button" :disabled="busy" @click="revoke">Confirmar revogação</button>
            <button type="button" :disabled="busy" @click="pending = ''">Cancelar</button>
          </template>
          <div v-else class="access-actions">
            <button
              v-if="readOnly && client.reduceToken && canReduceToken(item)"
              type="button"
              :disabled="busy || !!editing || !!pending || !!rotation"
              @click="startReduction(item)"
            >
              Reduzir permissões
            </button>
            <button
              v-if="readOnly && canRotateToken(item)"
              type="button"
              class="secondary"
              :disabled="busy || !!editing || !!pending || !!rotation"
              @click="rotation = { id: item.tokenId, email: '', password: '', confirmed: false }"
            >
              Trocar segredo
            </button>
            <button
              type="button"
              class="secondary"
              :disabled="busy || !!editing || !!pending || !!rotation"
              @click="pending = item.tokenId"
            >
              Revogar token
            </button>
          </div>
        </template>
      </article>
    </section>
  </section>
</template>
