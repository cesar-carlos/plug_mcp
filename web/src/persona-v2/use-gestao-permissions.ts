import { computed, reactive, ref, watch, type ComputedRef, type Ref } from "vue";
import { issuanceExpiresAt } from "./access-workspace";
import { ConsoleRequestError } from "./model";
const GESTAO_PERMISSION_UNAVAILABLE = "Permissões indisponíveis nesta sessão.";
import {
  canSubmitPermissionWrite,
  draftsFromOffered,
  emptySecretState,
  initialSelectedGrantIds,
  gestaoTokenRequestSize,
  gestaoTokenWriteBody,
  hideSecret,
  inspectAfterLostSecret,
  markLostSecret,
  offeredActions,
  offeredAgentIds,
  presentIssuedSecret,
  revokeOneConnection,
  scopesFromDrafts,
  staleGeneration,
  toggleGroupSelection,
  type GestaoAction,
  type GestaoActorRole,
  type GestaoBindingDraft,
  type GestaoConnectionRow,
  type GestaoPermissionProfile,
  type GestaoSecretState,
  type GestaoVinculoGrant,
} from "./gestao-permissions";

export interface OwnerTokenSummary {
  tokenId: string;
  name: string;
  expiresAt: string | null;
  revokedAt: string | null;
  authorizationVersion?: number;
  directoryUntil?: string | null;
  actions?: readonly string[];
  agentIds?: readonly string[];
}
export interface OwnerTokenSelection {
  actions: string[];
  agentIds: string[];
}
export interface GestaoPermissionClient {
  readonly explicitSelection?: boolean;
  agentLabel?(id: string): string | undefined;
  readonly initialGrants?: readonly GestaoVinculoGrant[];
  readonly initialConnections?: readonly GestaoConnectionRow[];
  listTokens?(): Promise<readonly OwnerTokenSummary[]>;
  revokeToken?(tokenId: string): Promise<void>;
  reduceToken?(token: OwnerTokenSummary, selection: OwnerTokenSelection): Promise<void>;
  issue(
    body: ReturnType<typeof gestaoTokenWriteBody>,
  ): Promise<{ tokenId: string; secret: string }>;
  rotate(
    tokenId: string,
    expectedVersion: number,
    body: ReturnType<typeof gestaoTokenWriteBody>,
  ): Promise<{ tokenId: string; secret: string; version: number }>;
  inspect(tokenId: string): Promise<{ tokenId: string; name: string }>;
  revokeConnection(connectionId: string): Promise<void>;
  listOffered?: () => Promise<readonly GestaoVinculoGrant[]>;
}

export interface GestaoPermissionsState {
  drafts: GestaoBindingDraft[];
  connections: GestaoConnectionRow[];
  tokenName: string;
  tokenDays: number;
  tokenNoExpiry: boolean;
  secret: GestaoSecretState;
  tokenVersion: number;
  tokenId: string;
  unavailable: string;
  error: string;
}

export function emptyGestaoPermissionsState(
  offered: readonly GestaoVinculoGrant[],
  labels: Readonly<Record<string, string>>,
): GestaoPermissionsState {
  return {
    drafts: draftsFromOffered(offered, labels),
    connections: [],
    tokenName: "",
    tokenDays: 30,
    tokenNoExpiry: false,
    secret: emptySecretState(),
    tokenVersion: 1,
    tokenId: "",
    unavailable: "",
    error: "",
  };
}

export function useGestaoPermissions(
  client: GestaoPermissionClient,
  run: (action: () => Promise<void>) => Promise<void>,
  profile: Ref<GestaoPermissionProfile>,
  role: Ref<GestaoActorRole>,
  sessionKey: Ref<string>,
  clock: () => number = Date.now,
): {
  state: GestaoPermissionsState;
  dirty: Ref<boolean>;
  offered: Ref<readonly GestaoVinculoGrant[]>;
  preview: ComputedRef<ReturnType<typeof scopesFromDrafts>>;
  size: ComputedRef<ReturnType<typeof gestaoTokenRequestSize>>;
  canSubmit: ComputedRef<boolean>;
  switchContext: () => void;
  toggleAccount: (grantId: string, selected: boolean) => void;
  toggleAction: (grantId: string, action: GestaoAction, checked: boolean) => void;
  toggleAgent: (grantId: string, agentId: string, checked: boolean) => void;
  toggleNewIds: (grantId: string, checked: boolean) => void;
  issue: () => Promise<void>;
  rotate: () => Promise<void>;
  inspectLost: () => Promise<void>;
  hideSecret: () => void;
  revokeConnection: (connectionId: string) => Promise<void>;
} {
  const loadedOffered = ref<readonly GestaoVinculoGrant[]>(client.initialGrants ?? []);
  const offered = computed(() => loadedOffered.value);
  const labels = {};
  const state = reactive(emptyGestaoPermissionsState(offered.value, labels));
  state.connections = client.initialConnections?.map((row) => ({ ...row })) ?? [];
  const dirty = ref(false);
  let generation = 0;
  let inFlight = 0;

  function bump(): number {
    generation += 1;
    inFlight += 1;
    return generation;
  }

  function finish(expected: number): boolean {
    inFlight = Math.max(0, inFlight - 1);
    return staleGeneration(expected, generation);
  }

  const preview = computed(() => scopesFromDrafts(state.drafts));
  const writeBody = computed(() =>
    gestaoTokenWriteBody(
      state.tokenName,
      issuanceExpiresAt(state.tokenNoExpiry, state.tokenDays, clock()),
      state.drafts,
      offered.value,
    ),
  );
  const size = computed(() => gestaoTokenRequestSize(writeBody.value));
  const canSubmit = computed(() => canSubmitPermissionWrite(state.secret, size.value));

  function resetDrafts(): void {
    Object.assign(state, emptyGestaoPermissionsState(offered.value, labels));
    if (initialSelectedGrantIds(role.value).length > 0) {
      state.drafts = draftsFromOffered(offered.value, labels);
    }
    dirty.value = false;
  }

  function switchContext(): void {
    generation += 1;
    resetDrafts();
  }

  function toggleAccount(grantId: string, selected: boolean): void {
    const grant = offered.value.find((item) => item.grantId === grantId);
    const initial =
      client.explicitSelection && grant
        ? { ...grant, actions: [], agentIds: [], newIds: false }
        : grant;
    state.drafts = toggleGroupSelection(state.drafts, grantId, selected, initial);
    dirty.value = true;
  }

  function toggleAction(grantId: string, action: GestaoAction, checked: boolean): void {
    const grant = offered.value.find((item) => item.grantId === grantId);
    if (!offeredActions(grant).includes(action)) {
      return;
    }
    state.drafts = state.drafts.map((draft) => {
      if (draft.grantId !== grantId || !draft.selected) {
        return draft;
      }
      const actions = checked
        ? [...draft.actions.filter((item) => item !== action), action]
        : draft.actions.filter((item) => item !== action);
      return { ...draft, actions };
    });
    dirty.value = true;
  }

  function toggleAgent(grantId: string, agentId: string, checked: boolean): void {
    const grant = offered.value.find((item) => item.grantId === grantId);
    if (!offeredAgentIds(grant).includes(agentId)) {
      return;
    }
    state.drafts = state.drafts.map((draft) => {
      if (draft.grantId !== grantId || !draft.selected) {
        return draft;
      }
      const agentIds = checked
        ? [...draft.agentIds.filter((item) => item !== agentId), agentId]
        : draft.agentIds.filter((item) => item !== agentId);
      return { ...draft, agentIds };
    });
    dirty.value = true;
  }

  function toggleNewIds(grantId: string, checked: boolean): void {
    const grant = offered.value.find((item) => item.grantId === grantId);
    if (!grant?.newIds) {
      return;
    }
    state.drafts = state.drafts.map((draft) => {
      if (draft.grantId !== grantId || !draft.selected) {
        return draft;
      }
      return { ...draft, newIds: checked };
    });
    dirty.value = true;
  }

  async function issue(): Promise<void> {
    if (!canSubmit.value) {
      return;
    }
    const expected = bump();
    const pendingId = state.tokenId || `pending-${expected}`;
    state.tokenId = pendingId;
    state.error = "";
    await run(async () => {
      try {
        const result = await client.issue(writeBody.value);
        if (finish(expected)) {
          return;
        }
        state.tokenId = result.tokenId;
        state.secret = presentIssuedSecret(result.tokenId, result.secret);
        dirty.value = false;
      } catch (cause) {
        if (finish(expected)) {
          return;
        }
        applyFailure(cause, pendingId);
      }
    });
  }

  async function rotate(): Promise<void> {
    if (!canSubmit.value || !state.tokenId) {
      return;
    }
    const expected = bump();
    state.error = "";
    await run(async () => {
      try {
        const result = await client.rotate(state.tokenId, state.tokenVersion, writeBody.value);
        if (finish(expected)) {
          return;
        }
        state.tokenVersion = result.version;
        state.secret = presentIssuedSecret(result.tokenId, result.secret);
        dirty.value = false;
      } catch (cause) {
        if (finish(expected)) {
          return;
        }
        applyFailure(cause, state.tokenId || null);
      }
    });
  }

  async function inspectLost(): Promise<void> {
    if (!state.tokenId && !state.secret.tokenId) {
      return;
    }
    const expected = bump();
    await run(async () => {
      try {
        const listed = await client.inspect(state.secret.tokenId ?? state.tokenId);
        if (finish(expected)) {
          return;
        }
        state.tokenId = listed.tokenId;
        state.secret = inspectAfterLostSecret(state.secret);
        state.error = "";
      } catch (cause) {
        if (finish(expected)) {
          return;
        }
        applyFailure(cause);
      }
    });
  }

  async function revokeConnection(connectionId: string): Promise<void> {
    const expected = bump();
    await run(async () => {
      try {
        await client.revokeConnection(connectionId);
        if (finish(expected)) {
          return;
        }
        state.connections = revokeOneConnection(state.connections, connectionId);
      } catch (cause) {
        if (finish(expected)) {
          return;
        }
        applyFailure(cause, state.tokenId || null);
      }
    });
  }

  function applyFailure(cause: unknown, tokenId: string | null = state.tokenId || null): void {
    if (cause instanceof ConsoleRequestError && cause.code === "RESPONSE_UNCONFIRMED") {
      state.secret = markLostSecret(state.secret, tokenId);
      state.error = "Resultado não confirmado. Confira o cadastro antes de outra escrita.";
      return;
    }
    if (cause instanceof ConsoleRequestError && cause.code === "GESTAO_UNAVAILABLE") {
      state.unavailable = GESTAO_PERMISSION_UNAVAILABLE;
      return;
    }
    state.error = cause instanceof Error ? cause.message : "Não foi possível concluir a ação.";
  }

  async function refreshOffered(): Promise<void> {
    if (!client.listOffered) return;
    const current = generation;
    try {
      const grants = await client.listOffered();
      if (current !== generation) return;
      loadedOffered.value = grants;
      state.drafts = draftsFromOffered(grants, labels);
    } catch {
      if (current !== generation) return;
      loadedOffered.value = [];
      state.drafts = [];
      state.unavailable = GESTAO_PERMISSION_UNAVAILABLE;
    }
  }
  watch([sessionKey, profile], () => {
    loadedOffered.value = [];
    switchContext();
    void refreshOffered();
  });
  void refreshOffered();

  return {
    state,
    dirty,
    offered,
    preview,
    size,
    canSubmit,
    switchContext,
    toggleAccount,
    toggleAction,
    toggleAgent,
    toggleNewIds,
    issue,
    rotate,
    inspectLost,
    hideSecret: (): void => {
      state.secret = hideSecret(state.secret);
    },
    revokeConnection,
  };
}
