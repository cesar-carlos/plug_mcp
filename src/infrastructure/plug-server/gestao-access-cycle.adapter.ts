import { createHash, randomUUID } from "node:crypto";
import type {
  GestaoComprovante,
  GestaoDecisao,
  GestaoPedido,
  GestaoPublicLinkView,
  GestaoRequestSets,
} from "../../domain/persona-v2/gestao/acesso.js";
import { accessAttemptHadEffect } from "../../domain/persona-v2/gestao/access-round.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type {
  AccessRetry,
  GestaoAccessCyclePort,
  GestaoAccessListFilters,
  GestaoAccessListPage,
  GestaoAgentSummary,
  GestaoPublicDecisionProof,
} from "../../domain/ports/gestao-access-cycle.port.js";

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const incomplete = () =>
  new GestaoFailure(
    "GESTAO_UNAVAILABLE",
    503,
    randomUUID(),
    "Listagem incompleta. Atualize a consulta.",
  );
const readHubBody = async (response: Response): Promise<string> => {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const value: unknown = chunk.value;
    if (!(value instanceof Uint8Array)) throw incomplete();
    if ((bytes += value.byteLength) > 1024 * 1024) {
      await reader.cancel();
      throw incomplete();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
};
const unconfirmed = () =>
  new GestaoFailure(
    "GESTAO_OUTCOME_UNKNOWN",
    503,
    randomUUID(),
    "Confira o pedido antes de continuar.",
  );
const asStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) throw unconfirmed();
  return value as string[];
};

interface StoredAdapterAttempt {
  readonly contentHash: string;
  readonly comprovante: GestaoComprovante;
}

const hashDecision = (input: {
  readonly attemptId: string;
  readonly action: string;
  readonly requestId: string | null;
  readonly expectedRevision: number | null;
  readonly publicRef?: string;
  readonly token?: string;
}): string =>
  createHash("sha256")
    .update(
      JSON.stringify({
        attemptId: input.attemptId,
        action: input.action,
        requestId: input.requestId,
        expectedRevision: input.expectedRevision,
        publicRef: input.publicRef ?? null,
        token: input.token ?? null,
      }),
    )
    .digest("hex");

/**
 * Maps existing hub REST (H001–H017, H057–H060) onto the H02 cycle port.
 * Does not invent `/management/*` HTTP.
 * Sending attemptId + publicRef/expectedRevision is required; the pin hub
 * may still ignore the body. That is not V05 CAS on legacy REST.
 * H003 uses firstOnly, H005 carries the agent, action, status and revision.
 * Local attempt records are process-memory only — not hub persistence and
 * not attemptId on the public link.
 */
export class HubGestaoAccessCycleAdapter implements GestaoAccessCyclePort {
  constructor(
    private readonly deps: {
      readonly hubOrigin: string;
      readonly fetchImpl?: typeof fetch;
      readonly accessToken: () => string;
      readonly viewerToken?: () => string;
    },
    private readonly attempts = new Map<string, StoredAdapterAttempt>(),
    private readonly scope = "",
  ) {}

  forAccessToken(token: string): HubGestaoAccessCycleAdapter {
    if (!token)
      throw new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, attemptSupport(), "Sessão ausente.");
    const scope = createHash("sha256").update(token).digest("hex");
    return new HubGestaoAccessCycleAdapter(
      { ...this.deps, accessToken: () => token, viewerToken: () => token },
      this.attempts,
      scope,
    );
  }

  async readPair(input: {
    readonly clientId: string;
    readonly agentId: string;
    readonly viewer: "client" | "owner";
  }): Promise<GestaoPedido | null> {
    const json = await this.get(
      `/api/v1/client/me/agent-access-requests?agentId=${encodeURIComponent(input.agentId)}&search=${encodeURIComponent(input.agentId)}&pageSize=20`,
      "client",
    );
    const rec = asRecord(json) ?? {};
    if (!Array.isArray(rec.requests)) throw incomplete();
    const requests: unknown[] = rec.requests;
    if (
      rec.total !== requests.length ||
      requests.length > 20 ||
      rec.page !== 1 ||
      rec.pageSize !== 20 ||
      (rec.count !== undefined && rec.count !== requests.length)
    )
      throw incomplete();
    if (requests.length === 0) return null;
    // Only a verified empty page proves absence. Never start a request on a
    // different pair or pick one revision from multiple matching rows.
    const matches = requests.filter((item) =>
      this.matchesPair(item, input.clientId, input.agentId),
    );
    if (matches.length !== 1) throw incomplete();
    const pair = this.toPedido(matches[0], input.viewer);
    if (!pair || pair.revision < 1 || pair.estado === "unknown") throw incomplete();
    return pair;
  }

  async decide(decision: GestaoDecisao): Promise<GestaoComprovante> {
    const contentHash = hashDecision({
      attemptId: decision.attemptId,
      action: decision.action,
      requestId: decision.requestId,
      expectedRevision: decision.expectedRevision,
      publicRef: decision.publicRef,
    });
    const replayed = this.replayLocal(decision.attemptId, contentHash, decision);
    if (replayed) {
      return replayed;
    }
    const path =
      decision.action === "approve"
        ? `/api/v1/me/client-access-requests/${decision.requestId}/approve`
        : `/api/v1/me/client-access-requests/${decision.requestId}/reject`;
    const body: Record<string, unknown> = {
      attemptId: decision.attemptId,
      expectedRevision: decision.expectedRevision,
    };
    if (decision.publicRef) {
      body.publicRef = decision.publicRef;
    }
    const result = await this.post(path, body, "owner");
    const comprovante = this.comprovanteFromHttp(decision, result);
    this.remember(decision.attemptId, contentHash, comprovante);
    return comprovante;
  }

  readAttempt(attemptId: string): Promise<GestaoComprovante | null> {
    const stored = this.attempts.get(this.scope + attemptId);
    if (!stored) {
      return Promise.resolve(null);
    }
    return Promise.resolve(stored.comprovante);
  }

  async readPublicReview(token: string): Promise<GestaoPublicLinkView | null> {
    const result = await this.getResult(
      `/api/v1/client-access/review?token=${encodeURIComponent(token)}`,
    );
    if (!result.ok) {
      return null;
    }
    if (typeof result.body === "string") {
      return null;
    }
    return this.toPublicView(result.body, false);
  }

  async readPublicStatus(token: string): Promise<GestaoPublicLinkView | null> {
    const result = await this.getResult(
      `/api/v1/client-access/status?token=${encodeURIComponent(token)}`,
    );
    if (!result.ok) {
      return null;
    }
    return this.toPublicView(result.body, true);
  }

  async approveByPublicToken(
    token: string,
    attemptId: string,
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante> {
    return this.publicDecision(
      "/api/v1/client-access/approve",
      token,
      attemptId,
      "approved",
      proof,
    );
  }

  async rejectByPublicToken(
    token: string,
    attemptId: string,
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante> {
    return this.publicDecision("/api/v1/client-access/reject", token, attemptId, "rejected", proof);
  }

  async requestAccess(
    _clientId: string,
    agentIds: readonly string[],
    retry?: AccessRetry,
  ): Promise<GestaoRequestSets> {
    const path = retry
      ? "/api/v1/client/me/agent-access-requests/" + encodeURIComponent(retry.requestId) + "/retry"
      : "/api/v1/client/me/agents";
    const body = retry
      ? {
          action: retry.action,
          expectedRevision: retry.expectedRevision,
          expectedStatus: retry.expectedStatus,
          agentId: agentIds[0],
        }
      : { agentIds, firstOnly: true };
    const result = await this.post(path, body, "client").catch(() => {
      throw unconfirmed();
    });
    if (result.status === 400 || result.status === 404)
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        attemptSupport(),
        "Confira o agente e o pedido selecionados.",
      );
    if (result.status === 403)
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        attemptSupport(),
        "A conta não está autorizada.",
      );
    if (result.status === 429)
      throw new GestaoFailure(
        "GESTAO_LIMIT_EXCEEDED",
        429,
        attemptSupport(),
        "Limite de solicitações atingido.",
      );
    if (result.status === 409)
      throw new GestaoFailure(
        "GESTAO_VERSION_CONFLICT",
        409,
        attemptSupport(),
        "Pedido alterado ou limite atingido. Confira o estado atual.",
      );
    if (!result.ok) throw unconfirmed();
    const rec = asRecord(result.body) ?? {};
    const data = asRecord(rec.data) ?? rec;
    const sets = {
      requested: asStringArray(data.requested),
      alreadyApproved: asStringArray(data.alreadyApproved),
      newRequests: asStringArray(data.newRequests),
      reopened: asStringArray(data.reopened),
      debounced: asStringArray(data.debounced),
    };
    const received = new Set(Object.values(sets).flat());
    if (received.size !== new Set(agentIds).size || agentIds.some((id) => !received.has(id)))
      throw unconfirmed();
    return sets;
  }

  async listClientRequests(input: {
    readonly clientId: string;
    readonly filters: GestaoAccessListFilters;
  }): Promise<GestaoAccessListPage> {
    return this.list(
      "/api/v1/client/me/agent-access-requests",
      input.filters,
      "client",
      input.clientId,
    );
  }

  async listOwnerRequests(input: {
    readonly ownerUserId: string;
    readonly filters: GestaoAccessListFilters;
  }): Promise<GestaoAccessListPage> {
    void input.ownerUserId;
    return this.list("/api/v1/me/client-access-requests", input.filters, "owner");
  }

  async listAgents(_input: { readonly clientId: string }): Promise<readonly GestaoAgentSummary[]> {
    const items: GestaoAgentSummary[] = [];
    const seen = new Set<string>();
    let total: number | undefined;
    for (let page = 1; page <= 10; page++) {
      const rec = asRecord(
        await this.get(`/api/v1/client/me/agents?page=${page}&pageSize=50`, "client"),
      );
      if (
        !rec ||
        !Array.isArray(rec.agents) ||
        rec.agents.length > 50 ||
        rec.page !== page ||
        rec.pageSize !== 50 ||
        rec.count !== rec.agents.length ||
        typeof rec.total !== "number" ||
        !Number.isSafeInteger(rec.total) ||
        rec.total < 0 ||
        rec.total > 500 ||
        (total !== undefined && total !== rec.total)
      )
        throw incomplete();
      total = rec.total;
      for (const item of rec.agents) {
        const row = asRecord(item);
        if (
          !row ||
          typeof row.agentId !== "string" ||
          !row.agentId ||
          seen.has(row.agentId) ||
          typeof row.name !== "string"
        )
          throw incomplete();
        seen.add(row.agentId);
        items.push({
          agentId: row.agentId,
          displayName: row.name,
          catalogActive: row.status === "active",
          accessStatus: "approved",
          connectedObserved: row.isHubConnected === true,
        });
      }
      if (items.length === total) return items;
      if (rec.agents.length !== 50 || items.length > total) break;
    }
    throw incomplete();
  }

  private async list(
    path: string,
    filters: GestaoAccessListFilters,
    viewer: "client" | "owner",
    expectedClientId?: string,
  ): Promise<GestaoAccessListPage> {
    const params = new URLSearchParams();
    if (viewer === "owner" && filters.requestId) params.set("requestId", filters.requestId);
    if (filters.status) params.set("status", filters.status);
    if (filters.agentId) params.set("agentId", filters.agentId);
    if (filters.query) params.set("search", filters.query);
    // H004 and H015 accept up to 100 items per REST page.
    const requestedPageSize = Math.min(Math.max(filters.pageSize ?? 30, 1), 100);
    params.set("pageSize", String(requestedPageSize));
    if (filters.cursor) params.set("page", filters.cursor);
    const json = await this.get(
      `${path}?${params.toString()}`,
      viewer === "owner" ? "owner" : "client",
    );
    const rec = asRecord(json) ?? {};
    const { requests: rows, total, page, pageSize } = rec;
    if (
      !Array.isArray(rows) ||
      typeof total !== "number" ||
      !Number.isSafeInteger(total) ||
      total < 0 ||
      typeof page !== "number" ||
      page !== Number(filters.cursor ?? 1) ||
      pageSize !== requestedPageSize ||
      (rec.count !== undefined && rec.count !== rows.length) ||
      rows.length !==
        Math.min(requestedPageSize, Math.max(0, total - (page - 1) * requestedPageSize))
    )
      throw incomplete();
    const complete = page * requestedPageSize >= total;
    const items = rows.flatMap((item) => {
      if (expectedClientId && !this.matchesPair(item, expectedClientId, undefined)) {
        return [];
      }
      const pedido = this.toPedido(item, viewer);
      if (!pedido) {
        return [];
      }
      const row = asRecord(item) ?? {};
      return [
        {
          pedido,
          publicRef: typeof row.publicRef === "string" ? row.publicRef : pedido.roundId,
          accountName: typeof row.clientName === "string" ? row.clientName : "",
          agentName: typeof row.agentName === "string" ? row.agentName : pedido.agentId,
          currentAccess: row.hasAccess === true,
          canReopen: viewer === "client" && row.hasAccess === false && row.canReopen === true,
          deadlineAt: typeof row.expiresAt === "string" ? row.expiresAt : null,
        },
      ];
    });
    const verified =
      items.length === rows.length &&
      items.every(
        ({ pedido }) =>
          pedido.revision > 0 &&
          pedido.clientId &&
          pedido.estado !== "unknown" &&
          (!filters.status || filters.status === pedido.estado) &&
          (!filters.requestId || filters.requestId === pedido.requestId) &&
          (!filters.agentId || filters.agentId === pedido.agentId),
      ) &&
      new Set(items.map((item) => item.pedido.requestId)).size === items.length;
    if (!verified) return { items: [], pageVerified: false, complete: false, nextCursor: null };
    return {
      items,
      total,
      complete,
      pageVerified: true,
      nextCursor: complete ? null : String(page + 1),
    };
  }

  private matchesPair(value: unknown, clientId: string, agentId: string | undefined): boolean {
    const row = asRecord(value);
    if (!row) {
      return false;
    }
    const rowClientId = typeof row.clientId === "string" ? row.clientId : "";
    if (rowClientId.length === 0 || rowClientId !== clientId) {
      return false;
    }
    if (agentId !== undefined && row.agentId !== agentId) {
      return false;
    }
    return true;
  }

  private toPedido(value: unknown, viewer: "client" | "owner"): GestaoPedido | null {
    const row = asRecord(value);
    const requestId =
      typeof row?.id === "string"
        ? row.id
        : typeof row?.requestId === "string"
          ? row.requestId
          : "";
    const agentId = typeof row?.agentId === "string" ? row.agentId : "";
    const clientId = typeof row?.clientId === "string" ? row.clientId : "";
    if (!row || !requestId || !agentId) {
      return null;
    }
    const estado = this.estadoOf(row.status);
    const roundId = typeof row.roundId === "string" ? row.roundId : requestId;
    return {
      requestId,
      roundId,
      publicRef: typeof row.publicRef === "string" ? row.publicRef : roundId,
      revision:
        typeof row.revision === "number" && Number.isSafeInteger(row.revision) ? row.revision : 0,
      clientId,
      agentId,
      estado,
      eligibleActions:
        viewer === "owner" && estado === "pending" ? ["decidir", "conferir"] : ["conferir"],
      retryAfter: typeof row.retryAfter === "string" ? row.retryAfter : null,
    };
  }

  private estadoOf(value: unknown): GestaoPedido["estado"] {
    if (
      value === "pending" ||
      value === "approved" ||
      value === "rejected" ||
      value === "expired" ||
      value === "revoked"
    ) {
      return value;
    }
    return "unknown";
  }

  private toPublicView(body: unknown, _fromStatus: boolean): GestaoPublicLinkView | null {
    const rec = asRecord(body) ?? asRecord(asRecord(body)?.data);
    if (!rec) {
      return null;
    }
    return {
      requestId: typeof rec.requestId === "string" ? rec.requestId : null,
      roundId: typeof rec.roundId === "string" ? rec.roundId : null,
      revision: typeof rec.revision === "number" ? rec.revision : null,
      currentRound: rec.currentRound === true,
      estado: this.estadoOf(rec.status ?? rec.estado),
      tokenStatus:
        rec.tokenStatus === "expired" ||
        rec.tokenStatus === "superseded" ||
        rec.tokenStatus === "missing"
          ? rec.tokenStatus
          : "pending",
      clientEmail: "",
      clientName: typeof rec.clientName === "string" ? rec.clientName : "",
      agentId: typeof rec.agentId === "string" ? rec.agentId : "",
      agentName: typeof rec.agentName === "string" ? rec.agentName : undefined,
      eligibleActions: ["decidir", "conferir"],
    };
  }

  private comprovanteFromHttp(
    decision: Pick<GestaoDecisao, "attemptId" | "requestId" | "expectedRevision" | "action">,
    result: { ok: boolean; status: number },
  ): GestaoComprovante {
    if (result.status === 409) {
      return this.comprovante(decision, "conflict", "conferir");
    }
    if (result.status === 403) {
      return this.comprovante(decision, "forbidden", "nenhuma");
    }
    if (!result.ok) {
      return this.comprovante(decision, "unknown", "conferir");
    }
    return this.comprovante(
      decision,
      decision.action === "approve" ? "approved" : "rejected",
      "conferir",
    );
  }

  private comprovante(
    decision: Pick<GestaoDecisao, "attemptId" | "requestId" | "expectedRevision">,
    estado: GestaoComprovante["estado"],
    nextAction: GestaoComprovante["nextAction"],
  ): GestaoComprovante {
    return {
      attemptId: decision.attemptId,
      requestId: decision.requestId,
      revision: decision.expectedRevision,
      estado,
      nextAction,
      supportId: decision.attemptId,
    };
  }

  private replayLocal(
    attemptId: string,
    contentHash: string,
    decision: Pick<GestaoDecisao, "attemptId" | "requestId" | "expectedRevision">,
  ): GestaoComprovante | null {
    const existing = this.attempts.get(this.scope + attemptId);
    if (!existing) {
      return null;
    }
    if (existing.contentHash !== contentHash) {
      const conflicted = this.comprovante(decision, "conflict", "conferir");
      this.remember(attemptId, existing.contentHash, conflicted);
      return conflicted;
    }
    if (!accessAttemptHadEffect(existing.comprovante.estado)) {
      return existing.comprovante;
    }
    const lost = this.comprovante(decision, "lost_response", "conferir");
    this.remember(attemptId, contentHash, lost);
    return lost;
  }

  private remember(attemptId: string, contentHash: string, comprovante: GestaoComprovante): void {
    this.attempts.set(this.scope + attemptId, { contentHash, comprovante });
  }

  private async publicDecision(
    path: string,
    token: string,
    attemptId: string,
    estado: "approved" | "rejected",
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante> {
    const decision = {
      attemptId,
      requestId: null as string | null,
      expectedRevision: proof?.expectedRevision ?? null,
      action: estado === "approved" ? ("approve" as const) : ("reject" as const),
    };
    const contentHash = hashDecision({
      attemptId,
      action: decision.action,
      requestId: null,
      expectedRevision: proof?.expectedRevision ?? null,
      publicRef: proof?.publicRef,
      token,
    });
    const replayed = this.replayLocal(attemptId, contentHash, {
      attemptId,
      requestId: "",
      expectedRevision: proof?.expectedRevision ?? 0,
    });
    if (replayed) {
      return { ...replayed, requestId: null, revision: proof?.expectedRevision ?? null };
    }
    if (
      !proof ||
      !Number.isSafeInteger(proof.expectedRevision) ||
      (proof.expectedRevision ?? 0) < 1
    ) {
      return {
        attemptId,
        requestId: null,
        revision: null,
        estado: "conflict",
        nextAction: "conferir",
        supportId: attemptId,
      };
    }
    const body: Record<string, unknown> = { token, attemptId };
    if (proof?.publicRef) {
      body.publicRef = proof.publicRef;
    }
    if (proof?.expectedRevision !== undefined) {
      body.expectedRevision = proof.expectedRevision;
    }
    const result = await this.post(path, body, "public");
    const mapped = this.mapPublicHttp(result, attemptId, estado);
    this.remember(attemptId, contentHash, mapped);
    return mapped;
  }

  private mapPublicHttp(
    result: { ok: boolean; status: number },
    attemptId: string,
    estado: "approved" | "rejected",
  ): GestaoComprovante {
    if (result.status === 409) {
      return {
        attemptId,
        requestId: null,
        revision: null,
        estado: "conflict",
        nextAction: "conferir",
        supportId: attemptId,
      };
    }
    if (result.status === 403) {
      return {
        attemptId,
        requestId: null,
        revision: null,
        estado: "forbidden",
        nextAction: "nenhuma",
        supportId: attemptId,
      };
    }
    if (!result.ok) {
      return {
        attemptId,
        requestId: null,
        revision: null,
        estado: "unknown",
        nextAction: "conferir",
        supportId: attemptId,
      };
    }
    return {
      attemptId,
      requestId: null,
      revision: null,
      estado,
      nextAction: "conferir",
      supportId: attemptId,
    };
  }

  private async get(path: string, audience: "client" | "owner"): Promise<unknown> {
    const result = await this.getResult(path, audience);
    if (!result.ok) {
      throw new GestaoFailure("GESTAO_UNAVAILABLE", 503, attemptSupport(), "Hub indisponível.");
    }
    return result.body;
  }

  private async getResult(
    path: string,
    audience: "client" | "owner" | "public" = "public",
  ): Promise<{ ok: boolean; status: number; body: unknown }> {
    this.assertExistingPath(path);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (audience !== "public") {
      headers.Authorization = `Bearer ${this.token(audience)}`;
    }
    const response = await (this.deps.fetchImpl ?? fetch)(new URL(path, this.deps.hubOrigin), {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers,
    });
    const text = await readHubBody(response);
    return { ok: response.ok, status: response.status, body: parseJson(text) };
  }

  private async post(
    path: string,
    body: unknown,
    audience: "client" | "owner" | "public",
  ): Promise<{ ok: boolean; status: number; body: unknown }> {
    this.assertExistingPath(path);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (audience !== "public") {
      headers.Authorization = `Bearer ${this.token(audience)}`;
    }
    const response = await (this.deps.fetchImpl ?? fetch)(new URL(path, this.deps.hubOrigin), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers,
      body: JSON.stringify(body),
    });
    const text = await readHubBody(response);
    return { ok: response.ok, status: response.status, body: parseJson(text) };
  }

  private token(audience: "client" | "owner"): string {
    if (audience === "owner" && this.deps.viewerToken) {
      return this.deps.viewerToken();
    }
    return this.deps.accessToken();
  }

  private assertExistingPath(path: string): void {
    if (path.startsWith("/management/") || path.includes("/management/")) {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        attemptSupport(),
        "Gestão não inventa HTTP /management no hub.",
      );
    }
  }
}

const parseJson = (text: string): unknown => {
  try {
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return text;
  }
};

const attemptSupport = (): string => randomUUID();
