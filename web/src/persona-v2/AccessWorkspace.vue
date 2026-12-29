<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import AccessBearerSession from "./AccessBearerSession.vue";
import AccessTokenTabs from "./AccessTokenTabs.vue";
import GestaoPermissionsWorkspace from "./GestaoPermissionsWorkspace.vue";
import { ACCESS_TOKEN_TAB_SECTIONS, type AccessTokenTab } from "./access-workspace";
import ConfirmationDialog from "./ConfirmationDialog.vue";
import ConnectionPanel from "./ConnectionPanel.vue";
import OAuthConnectionInfo from "./OAuthConnectionInfo.vue";
import OAuthConnectionsPanel from "./OAuthConnectionsPanel.vue";
import OwnerDelegationPanel from "./OwnerDelegationPanel.vue";
import TokenIssuanceForm from "./TokenIssuanceForm.vue";
import TokenManager from "./TokenManager.vue";
import type { GrantPublication, Persona, Source } from "./model";
import type { UncertainIssuance } from "./token-permissions";
import { useTokenIssuance } from "./use-token-issuance";
import type { GestaoPermissionClient } from "./use-gestao-permissions";

const props = defineProps<{
  active: boolean;
  persona: Persona;
  api: <T>(url: string, body?: unknown) => Promise<T>;
  base: string;
  publications: Record<string, GrantPublication>;
  sources: Source[];
  disabled: boolean;
  confirmDiscard: () => Promise<boolean>;
  run: (action: () => Promise<void>, form?: string) => Promise<void>;
  call: <T>(tool: string, args: unknown) => Promise<T>;
  gestaoClient?: GestaoPermissionClient;
}>();
const bearer = defineModel<string>("bearer", { required: true });
const uncertainIssuance = defineModel<Record<string, UncertainIssuance>>("uncertainIssuance", {
  required: true,
});
const emit = defineEmits<{
  dirty: [value: boolean];
  lock: [value: boolean];
  status: [value: string];
}>();

const publicationsRef = computed(() => props.publications);
const personaId = computed(() => props.persona.id);
const base = computed(() => props.base);
const disabled = computed(() => props.disabled);
const {
  tokenLimits,
  tokenSkillLimits,
  selectedSkills,
  tokenAdministrative,
  tokenAdministrativeSources,
  tokenManagedIntegrations,
  tokenCanDelegate,
  tokenName,
  tokenDays,
  tokenNoExpiry,
  tokenCreationOpen,
  tokenRefresh,
  permissions: newTokenPermissions,
  dirty: issuanceDirty,
  issuanceRecovery,
  confirmation,
  answer,
  selectSkill,
  issueToken,
  inspectUncertainIssuance,
  startNewIssuance,
} = useTokenIssuance({
  publications: publicationsRef,
  personaId,
  api: (url, body) => props.api(url, body),
  base,
  disabled,
  run: (action, form) => props.run(action, form),
  bearer,
  uncertainIssuance,
  onStatus: (value) => emit("status", value),
  onIssued: (value) => void presentToken(value),
});
const tokenTab = ref<AccessTokenTab>("list");
const tokenGenerated = ref(false);
const gestaoSecret = ref("");
const gestaoSecretGenerated = ref(false);
async function presentToken(value: string): Promise<void> {
  bearer.value = value;
  if (!value) return;
  tokenGenerated.value = true;
  await selectTokenTab("connect");
}
async function presentGestaoSecret(value: string): Promise<void> {
  gestaoSecret.value = value;
  if (!value) return;
  gestaoSecretGenerated.value = true;
  await selectTokenTab("connect");
}
const connectBearer = computed({
  get: (): string => gestaoSecret.value || bearer.value,
  set: (value: string): void => {
    if (gestaoSecretGenerated.value || gestaoSecret.value) {
      gestaoSecret.value = value;
      if (!value) {
        gestaoSecretGenerated.value = false;
      }
      return;
    }
    bearer.value = value;
    if (!value) {
      tokenGenerated.value = false;
    }
  },
});
watch(bearer, (value) => {
  if (!value) tokenGenerated.value = false;
});
const tokenManagerDirty = ref(false);
const tokenManagerKey = ref(0);
const oauthConnectionsDirty = ref(false);
const oauthConnectionsKey = ref(0);
const delegationDirty = ref(false);
const delegationKey = ref(0);
const gestaoPermissionsDirty = ref(false);
const dirty = computed(
  () =>
    oauthConnectionsDirty.value ||
    issuanceDirty.value ||
    delegationDirty.value ||
    tokenManagerDirty.value ||
    gestaoPermissionsDirty.value,
);
watch(dirty, (value) => emit("dirty", value), { immediate: true });
onBeforeUnmount(() => {
  emit("dirty", false);
});

const route = useRoute();
const pendingInput = ref<AccessTokenTab>();
watch(
  [pendingInput, disabled],
  async ([tab, locked]) => {
    if (!tab || locked) return;
    await nextTick();
    if (!props.active || pendingInput.value !== tab || props.disabled) return;
    pendingInput.value = undefined;
    const panel = document.getElementById(ACCESS_TOKEN_TAB_SECTIONS[tab]);
    (panel?.querySelector<HTMLInputElement>("input:enabled") ?? panel)?.focus();
  },
  { flush: "post" },
);
watch(
  [() => props.active, () => route.query.aba],
  ([active, shortcut]) => {
    pendingInput.value = undefined;
    if (!active) return;
    if (shortcut === "usar") void selectTokenTab("connect", "input");
    if (shortcut === "novo") void selectTokenTab("new", "input");
  },
  { immediate: true, flush: "post" },
);

async function selectTokenTab(
  tab: AccessTokenTab,
  focus: "tab" | "panel" | "input" = "panel",
): Promise<void> {
  pendingInput.value = focus === "input" ? tab : undefined;
  tokenTab.value = tab;
  if (tab === "new") {
    tokenCreationOpen.value = true;
  }
  await nextTick();
  if (focus === "input" || !props.active || tokenTab.value !== tab) return;
  const id = ACCESS_TOKEN_TAB_SECTIONS[tab];
  const panel = document.getElementById(id);
  const button = document.getElementById(`tab-${id}`);
  if (focus === "tab") {
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
    return;
  }

  const alert =
    tab === "connections"
      ? document.querySelector<HTMLElement>(
          'section[aria-label="Delegação administrativa"] [role="alert"]',
        )
      : null;
  if (alert) {
    alert.focus();
    return;
  }
  panel?.focus({ preventScroll: true });
  const top = button?.getBoundingClientRect().top;
  if (
    top !== undefined &&
    (top < 0 || (panel?.getBoundingClientRect().top ?? 0) > window.innerHeight - 140)
  ) {
    button?.scrollIntoView({ block: "start" });
  }
}
</script>
<template>
  <section class="access-page">
    <ConfirmationDialog v-if="confirmation" v-bind="confirmation" @answer="answer" />
    <p>
      Controle os acessos desta persona. Autorizar uma conta, emitir um token e conceder acesso a
      fontes são decisões distintas. Cada token tem suas próprias permissões; conexões do ChatGPT
      usam o consentimento autorizado.
    </p>
    <AccessTokenTabs :selected="tokenTab" @select="selectTokenTab" />

    <TokenManager
      v-if="active"
      v-show="tokenTab === 'list'"
      id="access-token-list"
      :key="`${persona.id}:${tokenManagerKey}`"
      tabindex="-1"
      :api="api"
      :confirm-discard="confirmDiscard"
      :base="base"
      :refresh="tokenRefresh"
      :disabled="disabled"
      :publications="publications"
      :sources="sources"
      @dirty="tokenManagerDirty = $event"
      @lock="emit('lock', $event)"
      @bearer="presentToken"
    />

    <TokenIssuanceForm
      v-show="tokenTab === 'new' && (tokenCreationOpen || issuanceRecovery)"
      v-model:token-name="tokenName"
      v-model:selected-skills="selectedSkills"
      v-model:token-limits="tokenLimits"
      v-model:token-skill-limits="tokenSkillLimits"
      v-model:token-administrative="tokenAdministrative"
      v-model:token-administrative-sources="tokenAdministrativeSources"
      v-model:token-managed-integrations="tokenManagedIntegrations"
      v-model:token-can-delegate="tokenCanDelegate"
      v-model:token-no-expiry="tokenNoExpiry"
      v-model:token-days="tokenDays"
      :busy="disabled"
      :api="api"
      :base="base"
      :publications="publications"
      :sources="sources"
      :permissions="newTokenPermissions"
      :issuance-recovery="issuanceRecovery"
      @collapse="
        tokenCreationOpen = false;
        selectTokenTab('list');
      "
      @inspect="inspectUncertainIssuance"
      @start-new="startNewIssuance"
      @issue="issueToken"
      @select-skill="selectSkill"
    />

    <section
      v-show="tokenTab === 'connect'"
      id="access-connect"
      aria-labelledby="tab-access-connect"
      role="tabpanel"
      class="access-card"
      tabindex="-1"
    >
      <AccessBearerSession
        v-model:bearer="connectBearer"
        :disabled="disabled"
        :generated="gestaoSecretGenerated || tokenGenerated"
        @manage="selectTokenTab('list')"
        @create="selectTokenTab('new')"
        @status="emit('status', $event)"
      />
      <p v-if="bearer.trim() && !gestaoSecret && !gestaoSecretGenerated && !disabled">
        <RouterLink :to="{ name: 'knowledge' }">Abrir busca inteligente</RouterLink>
        <span class="field-help">
          O token fica em memória entre Tokens e conexões, Consultas e Conhecimento. Ao abrir
          Treinamentos, você precisará informá-lo novamente para buscar.
        </span>
      </p>
      <details class="permission-section">
        <summary>Testar conexão (opcional)</summary>
        <ConnectionPanel
          v-if="active"
          :key="persona.id"
          :persona-id="persona.id"
          :bearer="bearer"
          :call="call"
          @lock="emit('lock', $event)"
        />
      </details>
    </section>
    <GestaoPermissionsWorkspace
      v-if="active && gestaoClient"
      v-show="tokenTab === 'new' || tokenTab === 'connections'"
      :key="persona.id"
      profile="cliente"
      role="client"
      :session-key="persona.id"
      :busy="disabled"
      :run="run"
      :client="gestaoClient"
      @dirty="gestaoPermissionsDirty = $event"
      @lock="emit('lock', $event)"
      @issued="presentGestaoSecret"
    />

    <OAuthConnectionInfo
      v-if="active"
      v-show="tokenTab === 'chatgpt'"
      :key="persona.id"
      :api="api"
    />
    <OAuthConnectionsPanel
      v-if="active"
      v-show="tokenTab === 'connections'"
      :key="`${persona.id}:${oauthConnectionsKey}`"
      :api="api"
      :base="base"
      :disabled="disabled"
      :refresh="tokenRefresh"
      @dirty="oauthConnectionsDirty = $event"
      @lock="emit('lock', $event)"
    />
    <OwnerDelegationPanel
      v-if="active"
      v-show="tokenTab === 'connections'"
      :key="`delegation:${persona.id}:${delegationKey}`"
      :persona-id="persona.id"
      :visible="tokenTab === 'connections'"
      :api="api"
      @dirty="delegationDirty = $event"
      @lock="emit('lock', $event)"
    />
  </section>
</template>
