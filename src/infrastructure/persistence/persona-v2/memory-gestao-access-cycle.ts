/* eslint-disable @typescript-eslint/require-await -- in-memory fake of the async H02 cycle port */
import { createHash, randomUUID } from "node:crypto";
import type {
  GestaoComprovante,
  GestaoDecisao,
  GestaoPedido,
  GestaoPedidoEstado,
  GestaoPublicLinkView,
  GestaoRequestSets,
} from "../../../domain/persona-v2/gestao/acesso.js";
import {
  accessAttemptHadEffect,
  eligibleActionsForPedido,
  proveAccessRequestRound,
  selectedRoundStillPending,
} from "../../../domain/persona-v2/gestao/access-round.js";
import type {
  GestaoAccessCyclePort,
  GestaoAccessListFilters,
  GestaoAccessListPage,
  GestaoAgentSummary,
  GestaoPublicDecisionProof,
} from "../../../domain/ports/gestao-access-cycle.port.js";

const DEFAULT_PAGE = 30;
const DEFAULT_DEBOUNCE_MS = 60_000;

interface StoredPedido {
  requestId: string;
  roundId: string;
  publicRef: string;
  revision: number;
  clientId: string;
  agentId: string;
  ownerUserId: string;
  estado: GestaoPedidoEstado;
  requestedAt: number;
  retryAfter: string | null;
  hasAccess: boolean;
  accountName: string;
  agentName: string;
  catalogActive: boolean;
  connectedObserved: boolean;
  deadlineAt: string | null;
}

interface StoredAttempt {
  attemptId: string;
  contentHash: string;
  comprovante: GestaoComprovante;
}

interface StoredToken {
  token: string;
  requestId: string;
  roundId: string;
  expiresAt: number;
}

export interface MemoryGestaoAccessCycleOptions {
  readonly now?: () => number;
  readonly debounceMs?: number;
  readonly pageSize?: number;
}

const hashDecision = (decision: GestaoDecisao): string =>
  createHash("sha256")
    .update(
      JSON.stringify({
        action: decision.action,
        requestId: decision.requestId,
        expectedRevision: decision.expectedRevision,
      }),
    )
    .digest("hex");

export class MemoryGestaoAccessCycle implements GestaoAccessCyclePort {
  private readonly pedidos = new Map<string, StoredPedido>();
  private readonly attempts = new Map<string, StoredAttempt>();
  private readonly tokens = new Map<string, StoredToken>();
  private readonly now: () => number;
  private readonly debounceMs: number;
  private readonly defaultPageSize: number;
  noticeCount = 0;

  constructor(private readonly options: MemoryGestaoAccessCycleOptions = {}) {
    this.now = options.now ?? Date.now;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.defaultPageSize = options.pageSize ?? DEFAULT_PAGE;
  }

  seedAgent(input: {
    readonly clientId: string;
    readonly agentId: string;
    readonly ownerUserId: string;
    readonly accountName?: string;
    readonly agentName?: string;
    readonly catalogActive?: boolean;
    readonly connectedObserved?: boolean;
  }): void {
    const key = this.pairKey(input.clientId, input.agentId);
    if (this.pedidos.has(key)) {
      return;
    }
    this.pedidos.set(key, {
      requestId: "",
      roundId: "",
      publicRef: "",
      revision: 0,
      clientId: input.clientId,
      agentId: input.agentId,
      ownerUserId: input.ownerUserId,
      estado: "absent",
      requestedAt: 0,
      retryAfter: null,
      hasAccess: false,
      accountName: input.accountName ?? "Filial Sul",
      agentName: input.agentName ?? "Vendas",
      catalogActive: input.catalogActive ?? true,
      connectedObserved: input.connectedObserved ?? false,
      deadlineAt: null,
    });
  }

  lastTokenFor(requestId: string): string | undefined {
    for (const token of [...this.tokens.values()].reverse()) {
      if (token.requestId === requestId) {
        return token.token;
      }
    }
    return undefined;
  }

  expireToken(token: string, at = this.now() - 1): void {
    const stored = this.tokens.get(token);
    if (stored) {
      this.tokens.set(token, { ...stored, expiresAt: at });
    }
  }

  transferOwner(agentId: string, ownerUserId: string): void {
    for (const [key, pedido] of this.pedidos) {
      if (pedido.agentId === agentId) {
        this.pedidos.set(key, { ...pedido, ownerUserId });
      }
    }
  }

  revokeAccess(clientId: string, agentId: string): void {
    const stored = this.pedidos.get(this.pairKey(clientId, agentId));
    if (!stored || stored.requestId === "") {
      return;
    }
    this.pedidos.set(this.pairKey(clientId, agentId), {
      ...stored,
      hasAccess: false,
      estado: stored.estado === "approved" ? "revoked" : stored.estado,
    });
  }

  async readPair(input: {
    readonly clientId: string;
    readonly agentId: string;
    readonly viewer: "client" | "owner";
  }): Promise<GestaoPedido | null> {
    const stored = this.pedidos.get(this.pairKey(input.clientId, input.agentId));
    if (!stored || stored.requestId === "") {
      return null;
    }
    return this.toPedido(stored, input.viewer);
  }

  async decide(decision: GestaoDecisao): Promise<GestaoComprovante> {
    const existing = this.attempts.get(decision.attemptId);
    if (existing) {
      if (existing.contentHash !== hashDecision(decision)) {
        return this.comprovante(decision, "conflict", "conferir");
      }
      if (!accessAttemptHadEffect(existing.comprovante.estado)) {
        return existing.comprovante;
      }
      const lost = this.comprovante(decision, "lost_response", "conferir");
      this.attempts.set(decision.attemptId, { ...existing, comprovante: lost });
      return lost;
    }
    this.attempts.set(decision.attemptId, {
      attemptId: decision.attemptId,
      contentHash: hashDecision(decision),
      comprovante: this.comprovante(decision, "unknown", "conferir"),
    });
    const stored = this.findByRequestId(decision.requestId);
    if (!stored) {
      return this.storeAttempt(decision, this.comprovante(decision, "unknown", "conferir"));
    }
    if (stored.ownerUserId !== decision.actorUserId) {
      return this.storeAttempt(decision, this.comprovante(decision, "forbidden", "nenhuma"));
    }
    if (stored.revision !== decision.expectedRevision || stored.estado !== "pending") {
      return this.storeAttempt(decision, this.comprovante(decision, "conflict", "conferir"));
    }
    const estado = decision.action === "approve" ? "approved" : "rejected";
    const updated: StoredPedido = {
      ...stored,
      estado,
      revision: stored.revision + 1,
      hasAccess: decision.action === "approve",
      retryAfter: null,
    };
    this.pedidos.set(this.pairKey(stored.clientId, stored.agentId), updated);
    this.noticeCount += 1;
    return this.storeAttempt(
      decision,
      this.comprovante({ ...decision, expectedRevision: updated.revision }, estado, "conferir"),
    );
  }

  async readAttempt(attemptId: string): Promise<GestaoComprovante | null> {
    const stored = this.attempts.get(attemptId);
    if (!stored) {
      return null;
    }
    return stored.comprovante;
  }

  async readPublicReview(token: string): Promise<GestaoPublicLinkView | null> {
    return this.publicView(token, false);
  }

  async readPublicStatus(token: string): Promise<GestaoPublicLinkView | null> {
    return this.publicView(token, true);
  }

  async approveByPublicToken(
    token: string,
    attemptId: string,
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante> {
    return this.decideByToken(token, attemptId, "approve", proof);
  }

  async rejectByPublicToken(
    token: string,
    attemptId: string,
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante> {
    return this.decideByToken(token, attemptId, "reject", proof);
  }

  async requestAccess(clientId: string, agentIds: readonly string[]): Promise<GestaoRequestSets> {
    const unique = [...new Set(agentIds)];
    const requested: string[] = [];
    const alreadyApproved: string[] = [];
    const newRequests: string[] = [];
    const reopened: string[] = [];
    const debounced: string[] = [];
    for (const agentId of unique) {
      const key = this.pairKey(clientId, agentId);
      const stored = this.pedidos.get(key);
      if (!stored) {
        continue;
      }
      if (stored.hasAccess && stored.estado === "approved") {
        alreadyApproved.push(agentId);
        continue;
      }
      if (stored.estado === "pending") {
        if (this.now() - stored.requestedAt < this.debounceMs) {
          debounced.push(agentId);
          this.pedidos.set(key, {
            ...stored,
            retryAfter: new Date(stored.requestedAt + this.debounceMs).toISOString(),
          });
          continue;
        }
        this.issueToken(stored);
        this.noticeCount += 1;
        requested.push(agentId);
        this.pedidos.set(key, { ...stored, requestedAt: this.now(), retryAfter: null });
        continue;
      }
      if (stored.requestId === "" || stored.estado === "absent") {
        const requestId = randomUUID();
        const created: StoredPedido = {
          ...stored,
          requestId,
          roundId: requestId,
          publicRef: requestId,
          revision: 1,
          estado: "pending",
          requestedAt: this.now(),
          retryAfter: null,
          hasAccess: false,
        };
        this.pedidos.set(key, created);
        this.issueToken(created);
        this.noticeCount += 1;
        requested.push(agentId);
        newRequests.push(agentId);
        continue;
      }
      if (
        stored.estado === "rejected" ||
        stored.estado === "expired" ||
        stored.estado === "revoked" ||
        (stored.estado === "approved" && !stored.hasAccess)
      ) {
        const roundId = randomUUID();
        const reopenedRow: StoredPedido = {
          ...stored,
          roundId,
          publicRef: roundId,
          revision: stored.revision + 1,
          estado: "pending",
          requestedAt: this.now(),
          retryAfter: null,
          hasAccess: false,
        };
        this.pedidos.set(key, reopenedRow);
        this.issueToken(reopenedRow);
        this.noticeCount += 1;
        requested.push(agentId);
        reopened.push(agentId);
      }
    }
    return { requested, alreadyApproved, newRequests, reopened, debounced };
  }

  prove(
    requestId: string,
    proof: { publicRef?: string; expectedRevision?: number },
  ): "ok" | "not_found" | "conflict" {
    const stored = this.findByRequestId(requestId);
    const resolution = proveAccessRequestRound({
      requestId,
      pedido: stored
        ? {
            requestId: stored.requestId,
            roundId: stored.roundId,
            revision: stored.revision,
            publicRef: stored.publicRef,
          }
        : null,
      publicRef: proof.publicRef,
      expectedRevision: proof.expectedRevision,
    });
    return resolution.ok ? "ok" : resolution.reason;
  }

  stored(clientId: string, agentId: string): StoredPedido | undefined {
    return this.pedidos.get(this.pairKey(clientId, agentId));
  }

  async listClientRequests(input: {
    readonly clientId: string;
    readonly filters: GestaoAccessListFilters;
  }): Promise<GestaoAccessListPage> {
    return this.page(
      [...this.pedidos.values()].filter(
        (row) => row.clientId === input.clientId && row.requestId !== "",
      ),
      input.filters,
      "client",
    );
  }

  async listOwnerRequests(input: {
    readonly ownerUserId: string;
    readonly filters: GestaoAccessListFilters;
  }): Promise<GestaoAccessListPage> {
    return this.page(
      [...this.pedidos.values()].filter(
        (row) => row.ownerUserId === input.ownerUserId && row.requestId !== "",
      ),
      input.filters,
      "owner",
    );
  }

  async listAgents(input: { readonly clientId: string }): Promise<readonly GestaoAgentSummary[]> {
    return [...this.pedidos.values()]
      .filter((row) => row.clientId === input.clientId)
      .map((row) => ({
        agentId: row.agentId,
        displayName: row.agentName,
        catalogActive: row.catalogActive,
        accessStatus: row.hasAccess ? "approved" : row.requestId === "" ? "none" : row.estado,
        connectedObserved: row.connectedObserved,
      }));
  }

  private page(
    rows: StoredPedido[],
    filters: GestaoAccessListFilters,
    viewer: "client" | "owner",
  ): GestaoAccessListPage {
    const filtered = rows.filter((row) => {
      if (filters.requestId && row.requestId !== filters.requestId) return false;
      if (filters.status && row.estado !== filters.status) {
        return false;
      }
      if (filters.agentId && row.agentId !== filters.agentId) {
        return false;
      }
      if (filters.query) {
        const q = filters.query.toLocaleLowerCase("pt-BR");
        return (
          row.accountName.toLocaleLowerCase("pt-BR").includes(q) ||
          row.agentName.toLocaleLowerCase("pt-BR").includes(q)
        );
      }
      return true;
    });
    const size = filters.pageSize ?? this.defaultPageSize;
    const page = Number(filters.cursor ?? 1);
    const start = (page - 1) * size;
    const slice = filtered.slice(start, start + size);
    const complete = start + slice.length >= filtered.length;
    return {
      items: slice.map((row) => ({
        pedido: this.toPedido(row, viewer),
        publicRef: row.publicRef,
        accountName: row.accountName,
        agentName: row.agentName,
        currentAccess: row.hasAccess,
        canReopen:
          !row.hasAccess && ["rejected", "expired", "revoked", "approved"].includes(row.estado),
        deadlineAt: row.deadlineAt,
      })),
      complete,
      pageVerified: true,
      total: filtered.length,
      nextCursor: complete ? null : String(page + 1),
    };
  }

  private async decideByToken(
    token: string,
    attemptId: string,
    action: "approve" | "reject",
    proof?: GestaoPublicDecisionProof,
  ): Promise<GestaoComprovante> {
    const view = await this.publicView(token, false);
    const storedToken = this.tokens.get(token);
    const pedido = storedToken ? this.findByRequestId(storedToken.requestId) : undefined;
    if (!view || !pedido || !storedToken) {
      return {
        attemptId,
        requestId: null,
        revision: null,
        estado: "forbidden",
        nextAction: "nenhuma",
        supportId: attemptId,
      };
    }
    if (!view.currentRound || view.tokenStatus !== "pending" || pedido.estado !== "pending") {
      return {
        attemptId,
        requestId: pedido.requestId,
        revision: pedido.revision,
        estado: "conflict",
        nextAction: "conferir",
        supportId: attemptId,
      };
    }
    if (!this.publicProofMatches(pedido, proof)) {
      return {
        attemptId,
        requestId: pedido.requestId,
        revision: pedido.revision,
        estado: "conflict",
        nextAction: "conferir",
        supportId: attemptId,
      };
    }
    return this.decide({
      attemptId,
      requestId: pedido.requestId,
      expectedRevision: proof.expectedRevision ?? pedido.revision,
      action,
      actorUserId: pedido.ownerUserId,
      ...(proof.publicRef ? { publicRef: proof.publicRef } : {}),
    });
  }

  private publicProofMatches(
    pedido: StoredPedido,
    proof: GestaoPublicDecisionProof | undefined,
  ): proof is GestaoPublicDecisionProof {
    if (proof === undefined) {
      return false;
    }
    if (proof.publicRef === undefined && proof.expectedRevision === undefined) {
      return false;
    }
    return proveAccessRequestRound({
      requestId: pedido.requestId,
      pedido: {
        requestId: pedido.requestId,
        roundId: pedido.roundId,
        revision: pedido.revision,
        publicRef: pedido.publicRef,
      },
      publicRef: proof.publicRef,
      expectedRevision: proof.expectedRevision,
    }).ok;
  }

  private async publicView(
    token: string,
    mayExpire: boolean,
  ): Promise<GestaoPublicLinkView | null> {
    const storedToken = this.tokens.get(token);
    if (!storedToken) {
      return {
        requestId: null,
        roundId: null,
        revision: null,
        currentRound: false,
        estado: "forbidden",
        tokenStatus: "missing",
        clientEmail: "",
        clientName: "",
        agentId: "",
        eligibleActions: ["nenhuma"],
      };
    }
    const pedido = this.findByRequestId(storedToken.requestId);
    if (!pedido) {
      return null;
    }
    const currentRound = storedToken.roundId === pedido.roundId;
    const expired = storedToken.expiresAt <= this.now();
    if (
      mayExpire &&
      expired &&
      currentRound &&
      selectedRoundStillPending(storedToken, {
        requestId: pedido.requestId,
        roundId: pedido.roundId,
        estado: pedido.estado,
      })
    ) {
      this.pedidos.set(this.pairKey(pedido.clientId, pedido.agentId), {
        ...pedido,
        estado: "expired",
        revision: pedido.revision + 1,
      });
    }
    const current = this.findByRequestId(storedToken.requestId) ?? pedido;
    const tokenStatus = expired ? "expired" : currentRound ? "pending" : "superseded";
    return {
      requestId: current.requestId,
      roundId: current.roundId,
      revision: current.revision,
      currentRound,
      estado: current.estado === "absent" ? "forbidden" : current.estado,
      tokenStatus,
      clientEmail: "hidden@example.test",
      clientName: current.accountName,
      agentId: current.agentId,
      agentName: current.agentName,
      eligibleActions: eligibleActionsForPedido({
        estado: current.estado,
        viewer: "owner",
        debounced: false,
      }),
    };
  }

  private issueToken(pedido: StoredPedido): void {
    const token = randomUUID();
    this.tokens.set(token, {
      token,
      requestId: pedido.requestId,
      roundId: pedido.roundId,
      expiresAt: this.now() + 24 * 60 * 60 * 1000,
    });
  }

  private toPedido(stored: StoredPedido, viewer: "client" | "owner"): GestaoPedido {
    const debounced = stored.retryAfter !== null && stored.estado === "pending";
    return {
      requestId: stored.requestId,
      roundId: stored.roundId,
      revision: stored.revision,
      clientId: stored.clientId,
      agentId: stored.agentId,
      estado: stored.estado,
      eligibleActions: eligibleActionsForPedido({
        estado: stored.estado,
        viewer,
        debounced,
      }),
      retryAfter: stored.retryAfter,
    };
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

  private storeAttempt(decision: GestaoDecisao, comprovante: GestaoComprovante): GestaoComprovante {
    this.attempts.set(decision.attemptId, {
      attemptId: decision.attemptId,
      contentHash: hashDecision(decision),
      comprovante,
    });
    return comprovante;
  }

  private findByRequestId(requestId: string): StoredPedido | undefined {
    return [...this.pedidos.values()].find((row) => row.requestId === requestId);
  }

  private pairKey(clientId: string, agentId: string): string {
    return `${clientId}:${agentId}`;
  }
}
