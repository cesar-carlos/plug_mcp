import { computed, reactive, ref, type Ref } from "vue";
import { ConsoleRequestError } from "../model";
import { defaultRequestFilters as emptyFilters } from "./adapter";
import { W02_SOURCE_ASSISTANT_MOUNT } from "./contracts";
import { actingContextLabel, createAttemptId, requestListKind } from "./next-action";
import { publicReviewPathWithoutCode } from "./sentinels";
import type {
  AccessAttempt,
  AccessRequest,
  AgentSummary,
  DecisionIntent,
  GestaoPort,
  GestaoSession,
  LoginProfile,
  PublicAccessReview,
  RequestFilters,
  RequestPage,
  SessionAccount,
} from "./types";

export interface GestaoWorkspaceState {
  session: GestaoSession | null;
  accounts: SessionAccount[];
  actingAccountRef: string;
  agents: AgentSummary[];
  clientNotice: string;
  clientPage: RequestPage | null;
  inboxPage: RequestPage | null;
  attempts: Record<string, AccessAttempt>;
  publicReview: PublicAccessReview | null;
  additionalEmail: string;
  additionalPassword: string;
  selectedRequestId: string;
  pendingDecision: DecisionIntent | null;
  unavailable: string;
}

export function emptyGestaoState(): GestaoWorkspaceState {
  return {
    session: null,
    accounts: [],
    actingAccountRef: "",
    agents: [],
    clientNotice: "",
    clientPage: null,
    inboxPage: null,
    attempts: {},
    publicReview: null,
    additionalEmail: "",
    additionalPassword: "",
    selectedRequestId: "",
    pendingDecision: null,
    unavailable: "",
  };
}

export function useGestaoConsole(
  port: GestaoPort,
  run: (action: () => Promise<void>) => Promise<void>,
  profile: Ref<LoginProfile>,
  _logged: Ref<boolean>,
): {
  state: GestaoWorkspaceState;
  dirty: Ref<boolean>;
  actingLabel: Ref<string>;
  actingAccount: Ref<SessionAccount | undefined>;
  ownerAccount: Ref<SessionAccount | undefined>;
  clientFilters: Ref<RequestFilters>;
  inboxFilters: Ref<RequestFilters>;
  clientListKind: Ref<ReturnType<typeof requestListKind> | "waiting">;
  inboxListKind: Ref<ReturnType<typeof requestListKind> | "waiting">;
  sourceMountId: string;
  applySession: (session: GestaoSession) => void;
  reset: () => void;
  discardInFlight: () => void;
  loadClientSurface: (silent?: boolean) => Promise<void>;
  loadInbox: (silent?: boolean) => Promise<void>;
  switchActingAccount: (accountRef: string) => Promise<void>;
  authenticateAdditional: () => Promise<void>;
  submitClientAction: (
    request: AccessRequest | undefined,
    agentId: string,
    action: "request" | "resend" | "reopen",
  ) => Promise<void>;
  checkAttempt: (attemptId: string) => Promise<void>;
  beginDecision: (request: AccessRequest, decision: "approve" | "reject", review?: string) => void;
  confirmDecision: () => Promise<void>;
  cancelDecision: () => void;
  openPublicReview: (code: string) => Promise<void>;
  clearPublicCodeFromLocation: () => void;
  clearPublicReview: () => void;
} {
  const state = reactive(emptyGestaoState());
  const dirty = ref(false);
  let generation = 0;
  let clientLoad = 0;
  let inboxLoad = 0;
  const clientFilters = ref<RequestFilters>({ ...emptyFilters() });
  const inboxFilters = ref<RequestFilters>({ ...emptyFilters() });

  function bump(): number {
    generation += 1;
    return generation;
  }

  function stale(expected: number): boolean {
    return expected !== generation;
  }

  const ownerAccount = computed(
    () => state.session?.ownerAccount ?? state.accounts.find((item) => item.role === "owner"),
  );
  const actingAccount = computed(
    () =>
      state.accounts.find((item) => item.accountRef === state.actingAccountRef) ??
      ownerAccount.value,
  );
  const actingLabel = computed(() =>
    actingContextLabel({
      profile: profile.value,
      actorName: state.session?.actor.displayName || state.session?.actor.emailMasked || "",
      ownerName: ownerAccount.value?.displayName ?? null,
      actingName: actingAccount.value?.displayName ?? null,
      actingIsOwner: actingAccount.value?.role !== "additional",
    }),
  );
  const clientListKind = computed(() =>
    state.clientPage ? requestListKind(state.clientPage) : "waiting",
  );
  const inboxListKind = computed(() =>
    state.inboxPage ? requestListKind(state.inboxPage) : "waiting",
  );

  function applySession(session: GestaoSession): void {
    state.session = session;
    state.actingAccountRef = session.actingAccountRef ?? session.ownerAccount?.accountRef ?? "";
    state.unavailable = "";
    dirty.value = false;
  }

  function reset(): void {
    bump();
    const review = state.publicReview;
    Object.assign(state, emptyGestaoState());
    state.publicReview = review;
    clientFilters.value = emptyFilters();
    inboxFilters.value = emptyFilters();
    dirty.value = false;
  }

  function discardInFlight(): void {
    bump();
    state.additionalPassword = "";
    state.pendingDecision = null;
    dirty.value = false;
  }

  async function loadClientSurface(silent = false): Promise<void> {
    const expected = generation;
    const load = ++clientLoad;
    const outdated = () => stale(expected) || load !== clientLoad;
    const action = async (): Promise<void> => {
      state.clientPage = null;
      state.unavailable = "";
      const filters = { ...clientFilters.value };
      try {
        const accounts = await port.listAccounts();
        if (outdated()) return;
        state.accounts = [...accounts];
        if (!state.actingAccountRef) {
          state.actingAccountRef =
            accounts.find((item) => item.role === "owner")?.accountRef ??
            accounts[0]?.accountRef ??
            "";
        }
        if (!state.actingAccountRef) {
          return;
        }
        clientFilters.value = { ...filters, accountRef: state.actingAccountRef };
        const [agents, page] = await Promise.all([
          port.listAgents(state.actingAccountRef),
          port.listClientRequests(state.actingAccountRef, { ...clientFilters.value }),
        ]);
        if (outdated()) return;
        state.agents = [...agents];
        state.clientPage = page;
      } catch (cause) {
        if (outdated()) return;
        state.agents = [];
        if (cause instanceof ConsoleRequestError && cause.code === "GESTAO_UNAVAILABLE") {
          state.unavailable = cause.message;
          return;
        }
        if (silent) {
          state.unavailable =
            "Não foi possível confirmar os pedidos desta conta. Atualize a lista.";
          return;
        }
        throw cause;
      }
    };
    if (silent) {
      await action();
      return;
    }
    await run(action);
  }

  async function loadInbox(silent = false): Promise<void> {
    const expected = generation;
    const load = ++inboxLoad;
    const action = async (): Promise<void> => {
      state.inboxPage = null;
      state.unavailable = "";
      try {
        const page = await port.listInbox({ ...inboxFilters.value });
        if (stale(expected) || load !== inboxLoad) return;
        state.inboxPage = page;
      } catch (cause) {
        if (stale(expected) || load !== inboxLoad) return;
        if (cause instanceof ConsoleRequestError && cause.code === "GESTAO_UNAVAILABLE") {
          state.unavailable = cause.message;
          return;
        }
        if (silent) {
          state.unavailable = "Não foi possível confirmar os pedidos recebidos. Atualize a lista.";
          return;
        }
        throw cause;
      }
    };
    if (silent) {
      await action();
      return;
    }
    await run(action);
  }

  async function switchActingAccount(accountRef: string, withinAction = false): Promise<void> {
    if (accountRef === state.actingAccountRef) {
      return;
    }
    discardInFlight();
    state.attempts = {};
    state.actingAccountRef = accountRef;
    state.clientNotice = "";
    clientFilters.value = emptyFilters(accountRef);
    state.clientPage = null;
    state.agents = [];
    await loadClientSurface(withinAction);
  }

  async function authenticateAdditional(): Promise<void> {
    const email = state.additionalEmail;
    const password = state.additionalPassword;
    state.additionalPassword = "";
    dirty.value = false;
    const expected = bump();
    await run(async () => {
      const account = await port.authenticateAdditionalAccount(email, password);
      if (stale(expected)) {
        return;
      }
      if (!account) {
        state.additionalEmail = "";
        await loadClientSurface(true);
        return;
      }
      if (!state.accounts.some((item) => item.accountRef === account.accountRef)) {
        state.accounts = [...state.accounts, account];
      }
      state.additionalEmail = "";
      await switchActingAccount(account.accountRef, true);
    });
  }

  async function submitClientAction(
    request: AccessRequest | undefined,
    agentId: string,
    action: "request" | "resend" | "reopen",
  ): Promise<void> {
    const accountRef = state.actingAccountRef;
    if (
      !accountRef ||
      (request && (request.accountRef !== accountRef || request.agentId !== agentId))
    ) {
      return;
    }
    const attemptId = createAttemptId();
    const expected = generation;
    await run(async () => {
      state.clientNotice = "";
      const attempt = await port
        .submitRequest({
          attemptId,
          accountRef,
          agentId,
          action,
          requestId: request?.requestId ?? null,
          expectedRevision: request?.revision ?? null,
          ...(request ? { expectedStatus: request.status } : {}),
        })
        .catch((cause: unknown) => {
          if (stale(expected)) return null;
          if (
            cause instanceof ConsoleRequestError &&
            (cause.code === "RESPONSE_UNCONFIRMED" || cause.status === 409)
          ) {
            state.clientPage = null;
            clientFilters.value = { ...emptyFilters(accountRef), agentId };
            state.clientNotice =
              "Use Aplicar filtros para conferir o pedido deste agente antes de continuar.";
          }
          throw cause;
        });
      if (!attempt) return;
      if (stale(expected)) {
        return;
      }
      for (const previous of Object.values(state.attempts)) {
        if (previous.agentId === agentId) delete state.attempts[previous.attemptId];
      }
      state.attempts[attempt.attemptId] = attempt;
      if (attempt.status !== "confirmed") {
        state.clientPage = null;
        clientFilters.value = { ...emptyFilters(accountRef), agentId };
        state.clientNotice =
          "Resultado ainda incerto. Use Aplicar filtros para conferir a solicitação.";
        return;
      }
      clientFilters.value = { ...emptyFilters(accountRef), agentId };
      await loadClientSurface(true);
      if (stale(expected) || state.unavailable || state.clientPage?.filters.agentId !== agentId)
        return;
      state.clientNotice =
        attempt.nextAction === "debounced"
          ? "O prazo de reenvio ainda está em curso. Nenhum novo aviso foi enviado."
          : action === "request" && attempt.requestId
            ? "Já existe um pedido para este agente. Nenhum novo aviso foi enviado."
            : state.agents.some((a) => a.agentId === agentId && a.accessStatus === "approved")
              ? "Esta conta já tem acesso ao agente."
              : "Pedido atualizado. A lista está filtrada pelo ID do agente.";
    });
  }

  async function checkAttempt(attemptId: string): Promise<void> {
    const expected = generation;
    await run(async () => {
      const attempt = await port.readAttempt(
        profile.value,
        attemptId,
        state.actingAccountRef || null,
      );
      if (stale(expected)) {
        return;
      }
      state.attempts[attempt.attemptId] = attempt;
    });
  }

  function beginDecision(
    request: AccessRequest,
    decision: "approve" | "reject",
    review?: string,
  ): void {
    state.selectedRequestId = request.requestId;
    state.pendingDecision = {
      ...(review ? { review } : {}),
      attemptId: createAttemptId(),
      requestId: request.requestId,
      expectedRevision: request.revision,
      decision,
    };
    dirty.value = true;
  }

  async function confirmDecision(): Promise<void> {
    const intent = state.pendingDecision;
    if (!intent) {
      return;
    }
    const expected = generation;
    const review = state.publicReview;
    if (intent.review) {
      cancelDecision();
      if (review) return;
    }
    await run(async () => {
      const attempt = review
        ? await port.decidePublicLink(review.handle, intent)
        : await port.decide(intent);
      if (stale(expected)) {
        return;
      }
      state.attempts[attempt.attemptId] = attempt;
      state.pendingDecision = null;
      dirty.value = false;
      if (!review) {
        inboxFilters.value = { ...inboxFilters.value, cursor: undefined };
        await loadInbox(true);
      }
    });
  }

  function cancelDecision(): void {
    state.pendingDecision = null;
    dirty.value = false;
  }

  async function openPublicReview(code: string): Promise<void> {
    const expected = generation;
    await run(async () => {
      const review = await port.reviewPublicLink(code);
      if (stale(expected)) {
        return;
      }
      state.publicReview = review;
    });
  }

  function clearPublicCodeFromLocation(): void {
    const nextHash = publicReviewPathWithoutCode(window.location.hash);
    if (window.location.hash === nextHash || window.location.hash === nextHash.slice(1)) {
      return;
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}${nextHash}`,
    );
  }

  function clearPublicReview(): void {
    bump();
    state.publicReview = null;
    state.pendingDecision = null;
    dirty.value = false;
  }

  return {
    state,
    dirty,
    actingLabel,
    actingAccount,
    ownerAccount,
    clientFilters,
    inboxFilters,
    clientListKind,
    inboxListKind,
    sourceMountId: W02_SOURCE_ASSISTANT_MOUNT,
    applySession,
    reset,
    discardInFlight,
    loadClientSurface,
    loadInbox,
    switchActingAccount,
    authenticateAdditional,
    submitClientAction,
    checkAttempt,
    beginDecision,
    confirmDecision,
    cancelDecision,
    openPublicReview,
    clearPublicCodeFromLocation,
    clearPublicReview,
  };
}

export { emptyFilters as gestaoEmptyFilters };
