import { computed, reactive, ref, watch, type ComputedRef, type Ref } from "vue";
import { ConsoleRequestError, type Source } from "./model";
import {
  attemptFromError,
  createSourceConnectionClient,
  verifyBodyFromContext,
  type SourceConnectionClient,
} from "./source-connection-client";
import {
  canCommitPreview,
  clearHolderCredentials,
  connectionContextKey,
  connectionIdentityKey,
  connectionPhase,
  discardOnSessionKindChange,
  isConnectionIdentitySwitch,
  emptyConnectionDraft,
  emptyHolderCredentials,
  forgetConnectionAttempt,
  hasHolderSecrets,
  isConnectionDraftDirty,
  previewExpired,
  recalledConnectionAttempt,
  rememberConnectionAttempt,
  type ConnectionPhase,
  type ConnectionSessionKind,
  type HolderContinuation,
  type SourceAttemptRecord,
  type SourceConnectionContext,
  type SourceConnectionDraft,
  type SourceConnectionPreview,
  type SourceHolderCredentials,
} from "./source-connection";

export interface SourceConnectionBindings {
  api: <T>(url: string, body?: unknown) => Promise<T>;
  run: (action: () => Promise<void>) => Promise<void>;
  personaId: () => string;
  context: () => SourceConnectionContext | undefined;
  resumeAttemptId: () => string | undefined;
  replacing: () => boolean;
  load: () => Promise<void>;
  storage?: Storage;
  now?: () => number;
  createAttemptId?: () => string;
  client?: SourceConnectionClient;
}

export function useSourceConnection(input: SourceConnectionBindings): {
  draft: SourceConnectionDraft;
  holder: SourceHolderCredentials;
  sessionKind: Ref<ConnectionSessionKind>;
  continuation: Ref<HolderContinuation | undefined>;
  attempt: Ref<SourceAttemptRecord | undefined>;
  preview: ComputedRef<SourceConnectionPreview | undefined>;
  phase: ComputedRef<ConnectionPhase>;
  savedSource: ComputedRef<Source | undefined>;
  connectionDirty: ComputedRef<boolean>;
  canConfirm: ComputedRef<boolean>;
  clearConnection: () => void;
  switchSessionKind: (kind: ConnectionSessionKind) => void;
  requestPreview: () => Promise<void>;
  confirmRegistration: () => Promise<void>;
  checkResult: () => Promise<void>;
  openSavedSource: (source: Source) => void;
} {
  const client = input.client ?? createSourceConnectionClient(input.api);
  const storage = input.storage;
  const draft = reactive(emptyConnectionDraft());
  const holder = reactive(emptyHolderCredentials());
  const sessionKind = ref<ConnectionSessionKind>("responsible");
  const continuation = ref<HolderContinuation>();
  const attempt = ref<SourceAttemptRecord>();
  const generation = ref(0);
  let inFlight = 0;
  const preview = computed(() => attempt.value?.preview);
  const phase = computed(() =>
    connectionPhase({
      context: input.context(),
      replacing: input.replacing(),
      sessionKind: sessionKind.value,
      attempt: attempt.value,
      preview: preview.value,
    }),
  );
  const savedSource = computed(() => {
    const current = attempt.value;
    if (current?.fonte && (current.status === "saved" || current.status === "existing")) {
      return current.fonte;
    }
    return undefined;
  });
  const connectionDirty = computed(() => {
    const status = attempt.value?.status;
    return (
      isConnectionDraftDirty(draft, holder) ||
      (!!status && status !== "saved" && status !== "existing")
    );
  });
  const canConfirm = computed(() =>
    canCommitPreview({
      phase: phase.value,
      sessionKind: sessionKind.value,
      preview: preview.value,
      now: (input.now ?? Date.now)(),
    }),
  );

  function bump(): number {
    generation.value += 1;
    return generation.value;
  }

  function isCurrent(started: number): boolean {
    return started === generation.value;
  }

  function clearSecretsAndDraft(): void {
    Object.assign(draft, emptyConnectionDraft());
    clearHolderCredentials(holder);
  }

  function clearConnection(): void {
    bump();
    const personaId = input.personaId();
    if (storage && personaId) {
      forgetConnectionAttempt(storage, personaId);
    }
    attempt.value = undefined;
    continuation.value = undefined;
    sessionKind.value = "responsible";
    clearSecretsAndDraft();
  }

  function switchSessionKind(kind: ConnectionSessionKind): void {
    if (sessionKind.value === kind) {
      return;
    }
    bump();
    discardOnSessionKindChange(sessionKind.value, kind, holder);
    sessionKind.value = kind;
  }

  function storedAttemptId(): string | undefined {
    return (
      input.resumeAttemptId() ??
      (storage && input.personaId()
        ? recalledConnectionAttempt(storage, input.personaId())
        : undefined)
    );
  }

  function resumeStoredAttempt(): void {
    if (attempt.value || !input.context()) {
      return;
    }
    const resume = storedAttemptId();
    if (resume) {
      attempt.value = { attemptId: resume, status: "uncertain" };
    }
  }

  function resetAttemptState(): void {
    bump();
    attempt.value = undefined;
    continuation.value = undefined;
    sessionKind.value = "responsible";
    clearSecretsAndDraft();
  }

  function applyAttempt(record: SourceAttemptRecord, started: number): void {
    if (!isCurrent(started)) {
      return;
    }
    attempt.value = record;
    const personaId = input.personaId();
    if (storage && personaId) {
      rememberConnectionAttempt(storage, personaId, record.attemptId);
    }
    if (
      record.status === "wrong_account" ||
      record.status === "revoked" ||
      record.status === "saved" ||
      record.status === "existing"
    ) {
      clearHolderCredentials(holder);
      Object.assign(draft, emptyConnectionDraft());
    }
  }

  function newAttemptId(): string {
    return input.createAttemptId?.() ?? crypto.randomUUID();
  }

  async function guarded(action: (started: number) => Promise<void>): Promise<void> {
    if (inFlight) {
      return;
    }
    const started = generation.value;
    inFlight += 1;
    try {
      await input.run(async () => {
        if (!isCurrent(started)) {
          return;
        }
        await action(started);
      });
    } finally {
      inFlight -= 1;
    }
  }

  async function requestPreview(): Promise<void> {
    const context = input.context();
    if (!context || input.replacing() || phase.value === "waiting_decision") {
      return;
    }
    if (
      phase.value === "uncertain" ||
      phase.value === "saved" ||
      phase.value === "existing" ||
      phase.value === "revoked" ||
      phase.value === "wrong_account"
    ) {
      return;
    }
    if (!hasHolderSecrets(holder)) {
      return;
    }
    const attemptId = attempt.value?.attemptId ?? newAttemptId();
    await guarded(async (started) => {
      try {
        const record = await client.verify(
          context.personaId,
          verifyBodyFromContext(
            context,
            attemptId,
            draft,
            holder,
            sessionKind.value,
            continuation.value?.continuationRef,
          ),
        );
        applyAttempt(record, started);
      } catch (cause) {
        const mapped = attemptFromError(cause, attemptId);
        if (mapped) {
          applyAttempt(mapped, started);
        }
        throw cause;
      } finally {
        if (isCurrent(started)) {
          clearHolderCredentials(holder);
        }
      }
    });
  }

  async function confirmRegistration(): Promise<void> {
    const context = input.context();
    const current = preview.value;
    if (!context || !current || !canConfirm.value) {
      return;
    }
    if (previewExpired(current, (input.now ?? Date.now)())) {
      if (attempt.value) {
        attempt.value = { ...attempt.value, status: "expired", preview: undefined };
      }
      return;
    }
    await guarded(async (started) => {
      try {
        const record = await client.commit(context.personaId, {
          attemptId: current.attemptId,
          previewRef: current.previewRef,
          expectedRevision: current.revision,
          confirmed: true,
        });
        applyAttempt(record, started);
        if (isCurrent(started) && record.status === "saved") {
          await input.load();
        }
      } catch (cause) {
        const mapped = attemptFromError(cause, current.attemptId);
        if (mapped) {
          applyAttempt(mapped, started);
        }
        if (cause instanceof ConsoleRequestError && cause.code === "RESPONSE_UNCONFIRMED") {
          applyAttempt({ attemptId: current.attemptId, status: "uncertain" }, started);
        }
        throw cause;
      }
    });
  }

  async function checkResult(): Promise<void> {
    const context = input.context();
    const attemptId = attempt.value?.attemptId ?? storedAttemptId();
    if (!context || !attemptId) {
      return;
    }
    await guarded(async (started) => {
      const record = await client.readAttempt(context.personaId, attemptId);
      applyAttempt(record, started);
      if (isCurrent(started) && (record.status === "saved" || record.status === "existing")) {
        await input.load();
      }
    });
  }

  function openSavedSource(source: Source): void {
    const current = attempt.value;
    if (!current) {
      return;
    }
    attempt.value = {
      ...current,
      status: current.status === "existing" ? "existing" : "saved",
      sourceId: source.id,
      fonte: source,
    };
  }

  let primed = false;
  let seenIdentity = "";
  let seenPersona = "";
  let seenReplacing = false;
  watch(
    [
      () => connectionIdentityKey(input.context()),
      () => input.personaId(),
      () => input.replacing(),
      () => connectionContextKey(input.context()),
    ],
    ([identity, persona, replacing]) => {
      if (!primed) {
        primed = true;
        seenIdentity = identity;
        seenPersona = persona;
        seenReplacing = replacing;
        resumeStoredAttempt();
        return;
      }
      const prevIdentity = seenIdentity;
      const prevPersona = seenPersona;
      const prevReplacing = seenReplacing;
      seenIdentity = identity;
      seenPersona = persona;
      seenReplacing = replacing;
      if (
        replacing !== prevReplacing ||
        isConnectionIdentitySwitch(prevIdentity, identity) ||
        isConnectionIdentitySwitch(prevPersona, persona)
      ) {
        resetAttemptState();
        return;
      }
      resumeStoredAttempt();
    },
    { immediate: true, flush: "sync" },
  );

  return {
    draft,
    holder,
    sessionKind,
    continuation,
    attempt,
    preview,
    phase,
    savedSource,
    connectionDirty,
    canConfirm,
    clearConnection,
    switchSessionKind,
    requestPreview,
    confirmRegistration,
    checkResult,
    openSavedSource,
  };
}
