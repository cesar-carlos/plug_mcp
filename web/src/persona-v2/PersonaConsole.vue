<script setup lang="ts">
import { computed, nextTick, ref, watch, onBeforeUnmount } from "vue";
import AccessWorkspace from "./AccessWorkspace.vue";
import CatalogWorkspace from "./CatalogWorkspace.vue";
import GestaoManagementAccess from "./GestaoManagementAccess.vue";
import { vFormFeedback } from "./form-feedback";
import ListSearch from "./ListSearch.vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { gestaoSurfaceAfterSession, readManagementAvailability } from "./console-navigation";
import { consoleAreas, navigationGroupsFor, type ConsoleArea } from "./navigation";
import type { AccessRequest } from "./gestao/types";
import PersonaAccounts from "./gestao/PersonaAccounts.vue";
import { matchesOwnerReview, readOwnerReview, type OwnerReview } from "./gestao/owner-review";
import AccountsWorkspace from "./gestao/AccountsWorkspace.vue";
import ActingContext from "./gestao/ActingContext.vue";
import AgentsWorkspace from "./gestao/AgentsWorkspace.vue";
import DecisionDialog from "./gestao/DecisionDialog.vue";
import InboxWorkspace from "./gestao/InboxWorkspace.vue";
import ServiceWorkspace from "./gestao/ServiceWorkspace.vue";
import { availableServices } from "./gestao/services";
import ProfileWorkspace from "./gestao/ProfileWorkspace.vue";
import ProfileMaintenance from "./gestao/ProfileMaintenance.vue";
import AgentMaintenance from "./gestao/AgentMaintenance.vue";
import PublicAccessReview from "./gestao/PublicAccessReview.vue";
import { createHttpGestaoPort } from "./gestao/adapter";
import {
  httpGestaoOwnerTokenClient,
  httpGestaoPersonaEntriesClient,
} from "./http-gestao-permissions";
import { gestaoEmptyFilters, useGestaoConsole } from "./gestao/use-gestao-console";
import GuidedSetupBanner from "./GuidedSetupBanner.vue";
import { usePersonaProgress } from "./use-persona-progress";
import UiIcon from "./UiIcon.vue";
import ConsoleHelp from "./ConsoleHelp.vue";
import ConsoleLogin from "./ConsoleLogin.vue";
import ConsoleNav from "./ConsoleNav.vue";
import DiscardDialog from "./DiscardDialog.vue";
import HistoryWorkspace from "./HistoryWorkspace.vue";
import IntegrationsWorkspace from "./IntegrationsWorkspace.vue";
import KnowledgeWorkspace from "./KnowledgeWorkspace.vue";
import OperationsWorkspace from "./OperationsWorkspace.vue";
import PersonaOverview from "./PersonaOverview.vue";
import PersonasWorkspace from "./PersonasWorkspace.vue";
import QueriesWorkspace from "./QueriesWorkspace.vue";
import SourcesWorkspace from "./SourcesWorkspace.vue";
import TrainingWorkspace from "./TrainingWorkspace.vue";
import AIQualityPanel from "./AIQualityPanel.vue";
import ThemeSelect from "./ThemeSelect.vue";
import { consoleFieldLabels } from "./console-errors";
import type { UncertainIssuance } from "./token-permissions";
import { useConsoleDiscard, type ConsoleDiscardBindings } from "./use-console-discard";
import { useConsolePersona, type ConsolePersonaHooks } from "./use-console-persona";
import { useConsoleQuery } from "./use-console-query";
import { useConsoleRun } from "./use-console-run";
import { useConsoleSession, type ConsoleSessionWorkspace } from "./use-console-session";
import {
  writeSourceConnectionHandoff,
  clearSourceConnectionHandoff,
  readSourceConnectionHandoff,
  type SourceConnectionContext,
} from "./source-connection";
import { useConsoleSources } from "./use-console-sources";
import { useConsoleTraining } from "./use-console-training";
import { useImportedDraftFocus } from "./use-imported-draft-focus";
import { ContextRequests, type Publication } from "./model";

const requests = new ContextRequests();
const knowledgeRequests = new ContextRequests();
const route = useRoute();
const router = useRouter();
const isPublicReview = computed(() => route.name === "public-review");
const area = computed(() => {
  const name = String(route.name ?? "personas");
  return (consoleAreas.some((item) => item.id === name) ? name : "personas") as ConsoleArea;
});
function focusContent() {
  document.getElementById("console-content")?.focus();
}
watch(
  [area, isPublicReview],
  ([value, publicReview]) => {
    document.title = `${publicReview ? "Revisão de acesso" : (consoleAreas.find((item) => item.id === value)?.label ?? "Console")} — Se7e`;
  },
  { immediate: true },
);
const menuOpen = ref(false);
const qualityDirty = ref(false);
watch(
  area,
  () => {
    if (logged.value) {
      window.scrollTo(0, 0);
      focusContent();
    }
  },
  { flush: "post" },
);
const {
  dialogOpen,
  confirmDiscard,
  answerDiscard,
  tokenDirty,
  accessKey,
  settingsDirty,
  settingsKey,
  iconDirty,
  iconKey,
  notificationsDirty,
  notificationsKey,
  knowledgeDirty,
  knowledgeKey,
  sourceKnowledgeDirty,
  explorerDirty,
  knowledgeMaintenanceDirty,
  sourceKnowledgeKey,
  federationDirty,
  federationKey,
  externalTestsDirty,
  externalTestsKey,
  integrationManagementDirty,
  integrationManagementKey,
  operationActionsDirty,
  operationActionsKey,
  externalActionsDirty,
  externalActionsKey,
  personaDirty,
  anyDirty,
  discardArea,
  resetPersonaEditors,
  bind: bindDiscard,
} = useConsoleDiscard();
let clearSession = (): void => undefined;
const {
  busy,
  error,
  message,
  errorArea,
  errorFields,
  errorForm,
  invalidField,
  focusErrorField,
  run,
} = useConsoleRun(area, () => {
  clearSession();
});
const uncertainIssuance = ref<Record<string, UncertainIssuance>>({});
const bearer = ref("");
const sessionWorkspace = {
  uncertainIssuance,
  knowledgeDirty,
  answerDiscard,
} as ConsoleSessionWorkspace;
const {
  logged,
  email,
  password,
  expiresSoon,
  csrf,
  api,
  knowledgeApi,
  gestaoApi,
  login,
  logout,
  switchProfile,
  clearSession: endSession,
  profile,
  gestaoSession,
} = useConsoleSession(
  run,
  message,
  requests,
  knowledgeRequests,
  confirmDiscard,
  () => anyDirty.value,
  sessionWorkspace,
);
clearSession = endSession;
const gestaoPort = createHttpGestaoPort(gestaoApi);
const management = ref<Awaited<ReturnType<typeof readManagementAvailability>>>({
  available: false,
  ownerTokens: false,
});
watch(
  logged,
  async (active, _previous, cleanup) => {
    if (active && management.value.available) return;
    let valid = true;
    cleanup(() => {
      valid = false;
    });
    management.value = { available: false, ownerTokens: false };
    const availability = await readManagementAvailability();
    if (valid) management.value = availability;
  },
  { immediate: true },
);
const ownerTokens = computed(() => management.value.ownerTokens);
const administrator = computed(() => {
  const session = gestaoSession.value;
  return (
    profile.value === "management" &&
    !!session?.managementAvailable &&
    availableServices(session).includes("F09")
  );
});

const gestao = useGestaoConsole(gestaoPort, run, profile, logged);
const ownerReview = ref<OwnerReview | null>(null);
watch(
  () => route.fullPath,
  () => {
    if (route.name !== "inbox") {
      if (gestao.inboxFilters.value.requestId) {
        gestao.inboxFilters.value = gestaoEmptyFilters();
        if (logged.value && profile.value === "management") void gestao.loadInbox(true);
      }
      ownerReview.value = null;
      return;
    }
    const parsed = readOwnerReview(route.query);
    if (!parsed) return;
    if (!logged.value) profile.value = "management";
    ownerReview.value = parsed;
    gestao.inboxFilters.value = {
      ...gestaoEmptyFilters(),
      ...(parsed.kind === "ready" ? { requestId: parsed.requestId } : {}),
    };
    if (logged.value && profile.value === "management") void gestao.loadInbox(true);
    void router.replace({ name: "inbox" });
  },
  { immediate: true },
);
watch(logged, (active) => {
  if (!active || profile.value !== "management") ownerReview.value = null;
});
function beginInboxDecision(item: AccessRequest, decision: "approve" | "reject") {
  const ref = ownerReview.value;
  if (ref && (!management.value.ownerPrepareDecision || !matchesOwnerReview(item, ref))) return;
  gestao.beginDecision(item, decision, ref?.kind === "ready" ? ref.review : undefined);
}
async function answerDecision(confirmed: boolean) {
  if (!confirmed) return gestao.cancelDecision();
  if (busy.value) return;
  const intent = gestao.state.pendingDecision;
  if (intent?.review) {
    const link = ownerReview.value;
    if (
      link?.kind !== "ready" ||
      link.review !== intent.review ||
      !management.value.ownerPrepareDecision ||
      !gestao.state.inboxPage?.items.some((item) => matchesOwnerReview(item, link))
    )
      return gestao.cancelDecision();
    ownerReview.value = { kind: "sent" };
  }
  await gestao.confirmDecision();
}
const gestaoTokenClient = computed(() =>
  httpGestaoOwnerTokenClient(
    api,
    () => ({
      id: gestaoSession.value?.actor.id ?? "",
      agentIds: gestao.state.inboxPage?.items.map((item) => item.agentId) ?? [],
    }),
    management.value.ownerReadOnly,
    management.value.ownerPrepareDecision,
  ),
);
watch(gestaoSession, (session) => {
  if (session) {
    gestao.applySession(session);
  } else {
    gestao.reset();
  }
});
watch([logged, profile], ([isLogged, currentProfile]) => {
  const surface = gestaoSurfaceAfterSession({
    logged: isLogged,
    profile: currentProfile,
    sessionProfile: gestaoSession.value?.profile ?? null,
  });
  if (surface === "none") {
    return;
  }
  if (surface === "inbox") {
    if (ownerReview.value?.kind === "ready")
      gestao.inboxFilters.value = {
        ...gestaoEmptyFilters(),
        requestId: ownerReview.value.requestId,
      };
    void gestao.loadInbox(true);
    if (gestao.state.publicReview) {
      void router.push({ name: "public-review" });
      return;
    }
    if (!isPublicReview.value) {
      void router.push({ name: "inbox" });
    }
    return;
  }
  if (gestaoSession.value?.managementAvailable) void gestao.loadClientSurface(true);
});
const publicReviewLogin = ref(false);
watch(isPublicReview, (open) => {
  if (open) {
    return;
  }
  publicReviewLogin.value = false;
  gestao.clearPublicReview();
});
watch(logged, (isLogged) => {
  if (isLogged) {
    publicReviewLogin.value = false;
  }
});
function requestManagementLogin(): void {
  publicReviewLogin.value = true;
  gestao.discardInFlight();
  void switchProfile("management");
}
watch(
  () => route.query.codigo ?? route.query.code,
  (code) => {
    if (!isPublicReview.value) {
      return;
    }
    const value = Array.isArray(code) ? code[0] : code;
    if (typeof value === "string" && value) {
      gestao.clearPublicCodeFromLocation();
      void gestao.openPublicReview(value);
    }
  },
  { immediate: true },
);
const navGroups = computed(() =>
  navigationGroupsFor(
    logged.value && gestaoSession.value?.managementAvailable ? profile.value : null,
    ownerTokens.value,
    administrator.value,
  ),
);
watch(
  () => [gestao.state.additionalPassword, gestao.state.pendingDecision] as const,
  ([secret, decision]) => {
    gestao.dirty.value = Boolean(secret) || Boolean(decision);
  },
);
const personaHooks: ConsolePersonaHooks = {
  syncQueryPublications() {
    return;
  },
  resetWorkspace() {
    return;
  },
  selectDraft() {
    return;
  },
  clearDependentEditors() {
    return;
  },
  currentDraftId: () => "",
};
const {
  personas,
  personaId,
  loadedPersonaId,
  personaForm,
  personaIconFile,
  personaSearch,
  matchingPersonas,
  sources,
  drafts,
  publications,
  tokenPublications,
  persona,
  personaOpen,
  newPersonaDirty,
  importedDraftFocus,
  path,
  readPersonaData,
  applyPersonaData,
  load,
  choosePersona,
  openPersona,
  createPersona,
  savePersona,
  changePersonaState,
  openImportedDraft,
  clearPersona,
} = useConsolePersona(
  api,
  run,
  confirmDiscard,
  () => personaDirty.value,
  () => anyDirty.value,
  discardArea,
  requests,
  message,
  error,
  logged,
  area,
  settingsDirty,
  personaHooks,
);
const gestaoPersonaEntriesClient = computed(() =>
  ownerTokens.value &&
  !management.value.ownerReadOnly &&
  persona.value &&
  gestaoSession.value?.ownerAccount
    ? httpGestaoPersonaEntriesClient(api, persona.value.id)
    : undefined,
);
Object.assign(sessionWorkspace, {
  personaSearch,
  uncertainIssuance,
  knowledgeDirty,
  answerDiscard,
  loadedPersonaId,
  personas,
  personaId,
  personaForm,
  clearPersona,
});
const iconAppearance = ref<{ base: string; revision: number; hasIcon: boolean }>();
function updateIconAppearance(value: { base: string; revision: number; hasIcon: boolean }) {
  if (value.base === path()) iconAppearance.value = value;
}
const guidedSetupBase = computed(() => path());
const guidedSetup = usePersonaProgress(api, guidedSetupBase);
const guidedSetupOpen = ref(true);
watch(
  [personaId, () => persona.value?.active],
  ([id, active]) => {
    guidedSetup.reset();
    guidedSetupOpen.value = true;
    if (id && active) void guidedSetup.load();
  },
  { immediate: true },
);
const {
  allowCancellation,
  canCancel,
  cancellationStatus,
  cancelQuery,
  queryPage,
  queryPageSize,
  submittedFilters,
  querySkill,
  querySql,
  queryValues,
  queryModes,
  queryDirty,
  grantedQueries,
  queryPublications,
  active,
  result,
  attachment,
  clearAttachment,
  clearQuerySession,
  resetQueryContext,
  mcp,
  inspectToken,
  query,
  createAttachment,
  downloadAttachment,
} = useConsoleQuery(requests, run, bearer, personaId, logged, publications, message);
const {
  training,
  name,
  slug,
  draftId,
  revision,
  preview,
  confirmed,
  reviewDate,
  skillSearch,
  queryDrafts,
  matchingDrafts,
  duplicateExamples,
  dirty,
  queryCaseDirty,
  queryTestsKey,
  externalSkillDirty,
  externalSkillKey,
  federationSkillDirty,
  federationSkillKey,
  operationSkillDirty,
  operationSkillKey,
  trainingKnowledgeDirty,
  trainingKnowledgeKey,
  mountedTrainingPanels,
  importedPanelsReady,
  resetTraining,
  editDraft,
  reloadTraining,
  selectDraft,
  changeTrainingSource,
  saveTraining,
  previewTraining,
  publishTraining,
  onTrainingRevisionSaved,
} = useConsoleTraining(
  drafts,
  sources,
  personaId,
  api,
  run,
  confirmDiscard,
  load,
  readPersonaData,
  applyPersonaData,
  path,
  message,
  area,
  busy,
  dialogOpen,
);
const connectionContext = ref<SourceConnectionContext>();
const resumeAttemptId = computed(() =>
  typeof route.query.tentativa === "string" ? route.query.tentativa : undefined,
);
const {
  sourceForm,
  sourceReplacement,
  replacementConfirmed,
  sourceOpen,
  sourceSearch,
  matchingSources,
  highlightedSourceId,
  sourceFormVersions,
  sourcesDirty,
  sourceLifecycleDirty,
  sourceDirty,
  remountSourceEditors,
  clearSourceState,
  addSource,
  beginSourceReplacement,
  cancelSourceReplacement,
  changeSourceState,
  saveSource,
  reloadSource,
  deleteSource,
  sourceConnection,
} = useConsoleSources(
  sources,
  api,
  run,
  confirmDiscard,
  load,
  path,
  message,
  () => {
    preview.value = undefined;
    confirmed.value = false;
    result.value = undefined;
  },
  {
    context: connectionContext,
    resumeAttemptId: () => resumeAttemptId.value,
    personaId: () => personaId.value,
  },
);
watch(
  [logged, personaId],
  ([isLogged, id], previous) => {
    if (!isLogged) {
      connectionContext.value = undefined;
      if (previous?.[0] && typeof window !== "undefined") {
        clearSourceConnectionHandoff(window.sessionStorage);
      }
      return;
    }
    const handoff =
      typeof window === "undefined"
        ? undefined
        : readSourceConnectionHandoff(window.sessionStorage);
    connectionContext.value = handoff && (!id || handoff.personaId === id) ? handoff : undefined;
  },
  { immediate: true },
);
const {
  draft: connectionDraft,
  holder: connectionHolder,
  sessionKind: connectionSessionKind,
  attempt: connectionAttempt,
  preview: connectionPreview,
  phase: connectionPhase,
  savedSource: connectionSavedSource,
  canConfirm: connectionCanConfirm,
  requestPreview,
  confirmRegistration,
  checkResult,
  openSavedSource,
  switchSessionKind,
} = sourceConnection;
async function startApprovedSource(request: AccessRequest) {
  const selected = persona.value;
  const account = gestao.actingAccount.value;
  const clientId =
    account?.clientId ?? (account?.role === "owner" ? gestaoSession.value?.actor.id : undefined);
  if (
    !selected?.active ||
    !clientId ||
    !account ||
    account.status !== "active" ||
    request.accountRef !== account.accountRef ||
    request.status !== "approved" ||
    !request.currentAccess ||
    request.revision < 1
  ) {
    message.value =
      "Selecione uma persona ativa e confira a autorização da conta antes de conectar a base.";
    return;
  }
  const context: SourceConnectionContext = {
    personaId: selected.id,
    personaName: selected.name,
    accountRef: account.accountRef,
    accountLabel: account.displayName,
    expectedClientId: clientId,
    agentId: request.agentId,
    agentName: request.agentName,
    requestId: request.requestId,
    requestRevision: String(request.revision),
    accessState: "approved",
    holderDistinct: account.role === "additional",
  };
  if (await router.push({ name: "sources" })) return;
  if (
    personaId.value !== selected.id ||
    gestao.actingAccount.value?.accountRef !== account.accountRef
  )
    return;
  connectionContext.value = context;
  sourceOpen.value = true;
  try {
    writeSourceConnectionHandoff(window.sessionStorage, context);
  } catch {
    message.value =
      "A conexão pode continuar nesta aba, mas a retomada após recarregar está indisponível.";
  }
}
watch(
  () => gestao.state.actingAccountRef,
  (next, previous) => {
    if (previous && next !== previous && connectionContext.value) {
      connectionContext.value = undefined;
      clearSourceConnectionHandoff(window.sessionStorage);
    }
  },
);
async function openFirstSource() {
  if (area.value !== "sources" || busy.value || !persona.value?.active) return;
  if (sources.value.length) {
    document.querySelector<HTMLInputElement>(".sources-workspace input[type=search]")?.focus();
    return;
  }
  sourceOpen.value = true;
  await nextTick();
  document
    .querySelector<HTMLInputElement>('#source-registration [data-error-field="sources:name"]')
    ?.focus();
}
watch(
  area,
  () => {
    if (route.query.abrir === "cadastro") void openFirstSource();
  },
  { flush: "post" },
);
useImportedDraftFocus({
  importedDraftFocus,
  busy,
  area,
  personaId,
  draftId,
  logged,
  importedPanelsReady,
});
personaHooks.syncQueryPublications = (published: Record<string, Publication>) => {
  if (querySkill.value && !published[querySkill.value]) {
    querySkill.value = "";
    result.value = undefined;
  }
};
personaHooks.selectDraft = selectDraft;
personaHooks.currentDraftId = () => draftId.value;
personaHooks.clearDependentEditors = () => {
  preview.value = undefined;
  confirmed.value = false;
  result.value = undefined;
};
personaHooks.resetWorkspace = () => {
  resetPersonaEditors();
  iconAppearance.value = undefined;
  skillSearch.value = "";
  importedDraftFocus.value = undefined;
  resetQueryContext();
  bearer.value = "";
  resetTraining();
  clearSourceState();
};
bindDiscard({
  busy,
  logged,
  personaId,
  persona,
  error,
  errorFields,
  message,
  menuOpen,
  bearer,
  clearQuerySession,
  queryDirty,
  trainingDirty: computed(() => dirty.value || qualityDirty.value),
  queryCaseDirty,
  trainingKnowledgeDirty,
  reviewDate,
  operationSkillDirty,
  federationSkillDirty,
  externalSkillDirty,
  sourceDirty,
  sourcesDirty,
  sourceLifecycleDirty,
  newPersonaDirty,
  resetTraining,
  remountSourceEditors,
  personaForm,
  personaIconFile,
  knowledgeRequests,
  managementDirty: gestao.dirty,
  ownerTokens,
  administrator,
  profile,
  discardManagement: gestao.discardInFlight,
} satisfies ConsoleDiscardBindings);
onBeforeUnmount(() => {
  clearAttachment();
  requests.reset();
  knowledgeRequests.reset();
});
</script>

<template>
  <main v-form-feedback :class="logged ? 'signed-in' : 'signed-out'">
    <a v-if="logged" class="skip-link" href="#console-content" @click.prevent="focusContent"
      >Pular para o conteúdo</a
    >
    <DiscardDialog v-if="dialogOpen" @answer="answerDiscard" />
    <DecisionDialog
      v-if="gestao.state.pendingDecision"
      :account-name="
        gestao.state.inboxPage?.items.find(
          (item) => item.requestId === gestao.state.pendingDecision?.requestId,
        )?.accountName ??
        gestao.state.publicReview?.accountName ??
        ''
      "
      :agent-name="
        gestao.state.inboxPage?.items.find(
          (item) => item.requestId === gestao.state.pendingDecision?.requestId,
        )?.agentName ??
        gestao.state.publicReview?.agentName ??
        ''
      "
      :decision="gestao.state.pendingDecision?.decision ?? 'approve'"
      :revision="gestao.state.pendingDecision?.expectedRevision ?? 0"
      @answer="answerDecision"
    />
    <PublicAccessReview
      v-if="isPublicReview && !(publicReviewLogin && !logged)"
      :review="gestao.state.publicReview"
      :busy="busy"
      :error="error"
      :logged-management="logged && profile === 'management'"
      @approve="
        gestao.beginDecision(
          {
            requestId: gestao.state.publicReview?.roundRef ?? '',
            publicRoundRef: gestao.state.publicReview?.roundRef ?? '',
            revision: gestao.state.publicReview?.revision ?? 0,
            accountRef: '',
            accountName: gestao.state.publicReview?.accountName ?? '',
            agentId: '',
            agentName: gestao.state.publicReview?.agentName ?? '',
            status: 'pending',
            deadlineAt: gestao.state.publicReview?.deadlineAt ?? null,
            resendAfter: null,
            currentAccess: false,
            outcome: null,
          },
          'approve',
        )
      "
      @reject="
        gestao.beginDecision(
          {
            requestId: gestao.state.publicReview?.roundRef ?? '',
            publicRoundRef: gestao.state.publicReview?.roundRef ?? '',
            revision: gestao.state.publicReview?.revision ?? 0,
            accountRef: '',
            accountName: gestao.state.publicReview?.accountName ?? '',
            agentId: '',
            agentName: gestao.state.publicReview?.agentName ?? '',
            status: 'pending',
            deadlineAt: gestao.state.publicReview?.deadlineAt ?? null,
            resendAfter: null,
            currentAccess: false,
            outcome: null,
          },
          'reject',
        )
      "
      @login="requestManagementLogin"
    />
    <ConsoleLogin
      v-else-if="!logged"
      v-model:email="email"
      v-model:password="password"
      v-model:profile="profile"
      :management-available="management.available"
      :busy="busy"
      :message="message"
      :error="error"
      @submit="login"
    />
    <div v-else class="console-layout">
      <ConsoleNav
        :area="area"
        :groups="navGroups"
        :next-step-area="profile === 'client' ? guidedSetup.nextStep.value?.area : undefined"
        :busy="busy"
        :expanded="menuOpen"
        @toggle="menuOpen = !menuOpen"
        @logout="logout"
      />
      <div class="console-workspace">
        <header class="workspace-header">
          <h2 id="console-content" tabindex="-1" class="area-heading">
            {{ consoleAreas.find((item) => item.id === area)?.label }}
          </h2>
          <ThemeSelect />
        </header>
        <ActingContext
          :label="gestao.actingLabel.value"
          :role="gestaoSession?.actor.role"
          :profile="profile"
          :owner-name="gestao.ownerAccount.value?.displayName ?? ''"
          :acting-name="gestao.actingAccount.value?.displayName ?? ''"
          :additional="gestao.actingAccount.value?.role === 'additional'"
        />
        <p v-if="message" role="status" class="success">{{ message }}</p>
        <p v-if="busy" role="status" class="notice processing-status">
          Processando solicitação… Aguarde a confirmação antes de repetir a ação.
        </p>
        <p v-if="expiresSoon" class="notice" role="status">
          Sua sessão termina em menos de dois minutos. Salve as edições pendentes.
        </p>
        <div v-if="error" role="alert" class="error area-error" tabindex="-1">
          <p>{{ error }}</p>
          <ul v-if="errorFields.length">
            <li v-for="field in errorFields" :key="field">
              <button type="button" class="secondary" @click="focusErrorField(field)">
                Confira {{ consoleFieldLabels[field] }}
              </button>
            </li>
          </ul>
        </div>
        <div class="context-toolbar">
          <fieldset v-if="profile === 'client'" :disabled="busy" class="switcher">
            <label
              ><UiIcon name="personas" />Persona<select :value="personaId" @change="choosePersona">
                <option value="">Selecione uma persona</option>
                <option
                  v-for="p in personas.filter(
                    (p) =>
                      area !== 'personas' || p.id === personaId || matchingPersonas.includes(p),
                  )"
                  :key="p.id"
                  :value="p.id"
                >
                  {{ p.name }}{{ p.active ? "" : " (suspensa)" }}
                </option>
              </select></label
            >
          </fieldset>
          <ConsoleHelp />
        </div>
        <CatalogWorkspace
          v-if="profile === 'client' && area === 'catalog'"
          :knowledge-key="knowledgeKey"
          :api="knowledgeApi"
          :confirm-discard="confirmDiscard"
          :disabled="busy"
          @dirty="knowledgeDirty = $event"
          @lock="busy = $event"
          @open-draft="openImportedDraft"
        />
        <p
          v-if="
            profile === 'client' &&
            !personaId &&
            area !== 'personas' &&
            area !== 'catalog' &&
            area !== 'accounts' &&
            area !== 'agents' &&
            area !== 'gestao-profile' &&
            area !== 'tokens'
          "
          class="empty-context"
        >
          {{
            personas.length
              ? "Selecione uma persona acima para acessar suas bases, treinamentos e permissões."
              : "Crie sua primeira persona para começar."
          }}
          <RouterLink :to="{ name: 'personas' }">Ir para Personas</RouterLink>
        </p>
        <GestaoManagementAccess
          v-if="
            ownerTokens && logged && profile === 'management' && !personaId && area === 'tokens'
          "
          v-show="area === 'tokens'"
          :active="area === 'tokens'"
          :busy="busy"
          :run="run"
          :client="gestaoTokenClient"
          :administrator="administrator"
          :read-only="management.ownerReadOnly"
          :prepare-decision="management.ownerPrepareDecision"
          :oauth="management.ownerOAuth"
          :api="api"
          @dirty="tokenDirty = $event"
          @lock="busy = $event"
          @status="message = $event"
        />
        <GuidedSetupBanner
          v-if="
            profile === 'client' &&
            persona?.active &&
            area !== 'overview' &&
            area !== 'personas' &&
            area !== 'catalog' &&
            area !== 'accounts' &&
            area !== 'agents' &&
            area !== 'gestao-profile'
          "
          :key="persona.id"
          v-model:open="guidedSetupOpen"
          :loading="guidedSetup.loading.value"
          :error="guidedSetup.error.value"
          :progress="guidedSetup.progress.value"
          :next-step="guidedSetup.nextStep.value"
          :pending-count="guidedSetup.pendingCount.value"
          @reload="guidedSetup.load()"
          @sources="openFirstSource"
        />
        <AccountsWorkspace
          v-if="profile === 'client' && area === 'accounts'"
          v-model:email="gestao.state.additionalEmail"
          v-model:password="gestao.state.additionalPassword"
          :accounts="gestao.state.accounts"
          :acting-account-ref="gestao.state.actingAccountRef"
          :owner-name="gestao.ownerAccount.value?.displayName ?? ''"
          :unavailable="gestao.state.unavailable"
          :busy="busy"
          @switch="gestao.switchActingAccount"
          @authenticate="gestao.authenticateAdditional"
        />
        <PersonaAccounts
          v-if="profile === 'client' && area === 'accounts' && management.personaAccounts"
          :key="persona?.id"
          :persona="persona"
          :run="run"
          :accounts="gestao.state.accounts"
          :busy="busy"
          :api="api"
        />
        <AgentsWorkspace
          v-if="profile === 'client' && area === 'agents'"
          v-model="gestao.clientFilters.value"
          :agents="gestao.state.agents"
          :page="gestao.state.clientPage"
          :list-kind="gestao.clientListKind.value"
          :attempts="gestao.state.attempts"
          :acting="gestao.actingAccount.value"
          :persona-id="personaId"
          :busy="busy"
          :unavailable="gestao.state.unavailable"
          :notice="gestao.state.clientNotice"
          @apply="
            gestao.state.clientNotice = '';
            gestao.loadClientSurface();
          "
          @request="gestao.submitClientAction(undefined, $event, 'request')"
          @resend="gestao.submitClientAction($event, $event.agentId, 'resend')"
          @reopen="gestao.submitClientAction($event, $event.agentId, 'reopen')"
          @follow="gestao.loadClientSurface"
          @check="gestao.checkAttempt"
          @configure="startApprovedSource"
          @open-source="router.push({ name: 'sources' })"
        />
        <AgentMaintenance
          v-if="
            profile === 'client' &&
            area === 'agents' &&
            gestao.actingAccount.value &&
            gestaoSession?.managementAvailable
          "
          :key="gestao.actingAccount.value.accountRef"
          :account="gestao.actingAccount.value"
          :api="api"
          :agents="gestao.state.agents"
          @refresh="gestao.loadClientSurface"
        />
        <InboxWorkspace
          v-if="profile === 'management' && area === 'inbox'"
          v-model="gestao.inboxFilters.value"
          :page="gestao.state.inboxPage"
          :list-kind="gestao.inboxListKind.value"
          :attempts="gestao.state.attempts"
          :busy="busy"
          :unavailable="gestao.state.unavailable"
          :review="ownerReview"
          :prepare-decision="management.ownerPrepareDecision"
          @close-review="
            ownerReview = null;
            gestao.inboxFilters.value = gestaoEmptyFilters();
            gestao.loadInbox();
          "
          @apply="gestao.loadInbox"
          @approve="beginInboxDecision($event, 'approve')"
          @reject="beginInboxDecision($event, 'reject')"
          @check="gestao.checkAttempt"
        />
        <ProfileWorkspace
          v-if="area === 'gestao-profile'"
          :session="gestao.state.session"
          :profile="profile"
        />
        <ProfileMaintenance
          v-if="area === 'gestao-profile' && gestaoSession?.managementAvailable"
          :key="'edit-' + gestaoSession.actor.id + profile"
          :api="api"
          :profile="profile"
          :csrf="csrf"
          @changed-password="logout"
        />
        <ServiceWorkspace
          v-if="
            gestaoSession &&
            (area === 'gestao-profile' || (area === 'gestao-global' && administrator))
          "
          :key="gestaoSession.actor.id + profile + area"
          :global-admin="area === 'gestao-global'"
          :ai="ownerTokens && (area !== 'gestao-global' || !!management.ownerReadOnly)"
          :prepare-clients="!!management.ownerPrepareDecision"
          :session="gestaoSession"
          :api="api"
        />
        <PersonasWorkspace
          v-if="profile === 'client'"
          v-model:open="personaOpen"
          v-model:name="personaForm.name"
          v-model:specialty="personaForm.specialty"
          v-model:instructions="personaForm.instructions"
          :active="area === 'personas'"
          :matches="matchingPersonas"
          :selected-id="personaId"
          :has-personas="personas.length > 0"
          :busy="busy"
          :invalid-field="invalidField"
          @select="openPersona"
          @submit="createPersona"
          @icon="personaIconFile = $event"
        >
          <fieldset v-if="personas.length > 1" :disabled="busy">
            <ListSearch
              v-model="personaSearch"
              placeholder="Buscar por nome ou especialidade"
              label="Buscar personas"
              :matches="matchingPersonas.length"
              :total="personas.length"
            />

            <p v-if="personaSearch && personaId" class="field-help">
              A persona selecionada permanece disponível mesmo quando não corresponde à busca.
            </p>
          </fieldset>
        </PersonasWorkspace>
        <template v-if="profile === 'client' && persona">
          <PersonaOverview
            v-show="area === 'overview'"
            :persona="persona"
            :guide="guidedSetup"
            :busy="busy"
            :error-fields="
              errorForm === 'persona-settings' && errorArea === area ? errorFields : []
            "
            :settings-key="settingsKey"
            :icon-key="iconKey"
            :icon-appearance="iconAppearance"
            :api="api"
            :base="path()"
            @save="savePersona"
            @change-state="changePersonaState"
            @settings-dirty="settingsDirty = $event"
            @icon-dirty="iconDirty = $event"
            @icon-current="updateIconAppearance"
          />
          <SourcesWorkspace
            v-show="area === 'sources'"
            v-model:source-search="sourceSearch"
            v-model:form="sourceForm"
            v-model:replacement-confirmed="replacementConfirmed"
            v-model:source-open="sourceOpen"
            v-model:connection-draft="connectionDraft"
            v-model:connection-holder="connectionHolder"
            :sources="sources"
            :matching-sources="matchingSources"
            :drafts="drafts"
            :highlighted-source-id="highlightedSourceId"
            :busy="busy"
            :invalid-field="invalidField"
            :replacement-name="sourceReplacement?.name"
            :source-form-versions="sourceFormVersions"
            :persona-id="personaId"
            :source-knowledge-key="sourceKnowledgeKey"
            :api="api"
            :base="path()"
            :confirm-discard="confirmDiscard"
            :active="area === 'sources'"
            :connection-context="connectionContext"
            :connection-phase="connectionPhase"
            :connection-session-kind="connectionSessionKind"
            :connection-attempt="connectionAttempt"
            :connection-preview="connectionPreview"
            :connection-saved-source="connectionSavedSource"
            :connection-can-confirm="connectionCanConfirm"
            @save="(id, input) => saveSource(id, input)"
            @rotate="(id, input) => saveSource(id, input, true)"
            @dirty="(id, value) => (sourcesDirty[id] = value)"
            @lifecycle-dirty="(id, value) => (sourceLifecycleDirty[id] = value)"
            @reload="reloadSource"
            @state="(id, active, input) => changeSourceState(id, active, input)"
            @replace="beginSourceReplacement"
            @delete="deleteSource"
            @submit="addSource"
            @cancel="cancelSourceReplacement"
            @knowledge-dirty="sourceKnowledgeDirty = $event"
            @lock="busy = $event"
            @preview="requestPreview"
            @confirm="confirmRegistration"
            @check="checkResult"
            @open-existing="openSavedSource"
            @switch-session="switchSessionKind"
          />
          <section
            v-if="area === 'training'"
            :key="`quality:${persona.id}`"
            class="training-quality"
            aria-label="Avaliação de respostas"
          >
            <AIQualityPanel
              :persona-base="path()"
              :api="api"
              :disabled="busy"
              :confirm-discard="confirmDiscard"
              @dirty="qualityDirty = $event"
              @lock="busy = $event"
            />
          </section>
          <TrainingWorkspace
            v-if="area === 'training'"
            v-model:skill-search="skillSearch"
            v-model:draft-id="draftId"
            v-model:training="training"
            v-model:name="name"
            v-model:slug="slug"
            v-model:revision="revision"
            v-model:review-date="reviewDate"
            v-model:preview="preview"
            v-model:confirmed="confirmed"
            :sources="sources"
            :query-drafts="queryDrafts"
            :matching-drafts="matchingDrafts"
            :publications="publications"
            :invalid-field="invalidField"
            :duplicate-examples="duplicateExamples"
            :dirty="dirty"
            :query-case-dirty="queryCaseDirty"
            :training-knowledge-dirty="trainingKnowledgeDirty"
            :busy="busy"
            :persona-id="persona.id"
            :query-tests-key="queryTestsKey"
            :training-knowledge-key="trainingKnowledgeKey"
            :federation-skill-key="federationSkillKey"
            :external-skill-key="externalSkillKey"
            :operation-skill-key="operationSkillKey"
            :api="api"
            :base="path()"
            :confirm-discard="confirmDiscard"
            @edit-draft="editDraft"
            @reload-training="reloadTraining"
            @save="saveTraining"
            @change-source="changeTrainingSource"
            @preview="previewTraining"
            @publish="publishTraining"
            @query-case-dirty="queryCaseDirty = $event"
            @training-knowledge-dirty="trainingKnowledgeDirty = $event"
            @federation-dirty="federationSkillDirty = $event"
            @external-dirty="externalSkillDirty = $event"
            @operation-dirty="operationSkillDirty = $event"
            @lock="busy = $event"
            @changed="load"
            @panel-mounted="mountedTrainingPanels.add($event)"
            @revision-saved="onTrainingRevisionSaved"
          />
          <AccessWorkspace
            v-if="persona"
            v-show="area === 'tokens'"
            :key="`${persona.id}:${accessKey}`"
            v-model:bearer="bearer"
            v-model:uncertain-issuance="uncertainIssuance"
            :active="area === 'tokens'"
            :persona="persona"
            :api="api"
            :base="path()"
            :publications="tokenPublications"
            :sources="sources"
            :disabled="busy"
            :confirm-discard="confirmDiscard"
            :run="run"
            :call="mcp"
            :gestao-client="gestaoPersonaEntriesClient"
            @dirty="tokenDirty = $event"
            @lock="busy = $event"
            @status="message = $event"
          />
          <QueriesWorkspace
            v-show="area === 'queries'"
            v-model:bearer="bearer"
            v-model:query-skill="querySkill"
            v-model:query-sql="querySql"
            v-model:query-values="queryValues"
            v-model:query-modes="queryModes"
            v-model:query-page-size="queryPageSize"
            v-model:allow-cancellation="allowCancellation"
            :busy="busy"
            :publications="queryPublications"
            :sources="sources"
            :active="active"
            :granted-queries="grantedQueries"
            :query-page="queryPage"
            :submitted-filters="submittedFilters"
            :result="result"
            :attachment="attachment"
            :persona-id="personaId"
            :federation-key="federationKey"
            :disabled="busy"
            :confirm-discard="confirmDiscard"
            :mcp="mcp"
            :active-area="area === 'queries'"
            :can-cancel="canCancel"
            :cancellation-status="cancellationStatus"
            @inspect="inspectToken"
            @cancel-query="cancelQuery"
            @query="query"
            @create-attachment="createAttachment"
            @download-attachment="downloadAttachment"
            @lock="busy = $event"
            @federation-dirty="federationDirty = $event"
          />
          <KnowledgeWorkspace
            v-if="area === 'knowledge'"
            v-model:bearer="bearer"
            :persona-id="personaId"
            :source-knowledge-key="sourceKnowledgeKey"
            :publications="tokenPublications"
            :sources="sources"
            :api="api"
            :base="path()"
            :call="mcp"
            :disabled="busy"
            :confirm-discard="confirmDiscard"
            @explorer-dirty="explorerDirty = $event"
            @maintenance-dirty="knowledgeMaintenanceDirty = $event"
            @knowledge-dirty="sourceKnowledgeDirty = $event"
            @lock="busy = $event"
          />
          <OperationsWorkspace
            v-if="area === 'operations'"
            :persona-id="personaId"
            :operation-actions-key="operationActionsKey"
            :notifications-key="notificationsKey"
            :api="api"
            :base="path()"
            :sources="sources"
            :disabled="busy"
            :bearer="bearer"
            :call="mcp"
            :confirm-discard="confirmDiscard"
            @bearer="bearer = $event"
            @actions-dirty="operationActionsDirty = $event"
            @notifications-dirty="notificationsDirty = $event"
            @lock="busy = $event"
          />
          <HistoryWorkspace
            v-if="area === 'history'"
            :persona-id="personaId"
            :api="api"
            :base="path()"
          />
          <IntegrationsWorkspace
            v-if="area === 'integrations'"
            :persona-id="personaId"
            :integration-management-key="integrationManagementKey"
            :external-tests-key="externalTestsKey"
            :external-actions-key="externalActionsKey"
            :api="api"
            :base="path()"
            :disabled="busy"
            :bearer="bearer"
            :call="mcp"
            :confirm-discard="confirmDiscard"
            @management-dirty="integrationManagementDirty = $event"
            @tests-dirty="externalTestsDirty = $event"
            @actions-dirty="externalActionsDirty = $event"
            @bearer="bearer = $event"
            @lock="busy = $event"
          />
        </template>
      </div>
    </div>
  </main>
</template>
