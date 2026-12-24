import { randomUUID } from "node:crypto";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import {
  GESTAO_F09_REVIEW_TTL_MS,
  type GestaoF03CatalogoFiltro,
  type GestaoF03CatalogoProjecao,
  type GestaoF09AccountStatus,
  type GestaoF09Impacto,
  type GestaoF09MetricasResumo,
  type GestaoF09Pagina,
  type GestaoF09Revisao,
  type GestaoF09Scope,
  type GestaoF09StatusOrigem,
  type GestaoF09Sessao,
} from "../../domain/persona-v2/gestao/admin.js";
import type { GestaoAdminHubPort } from "../../domain/ports/gestao-admin.port.js";

interface CatalogCursorV1 {
  readonly v: 1;
  readonly adminUserId: string;
  readonly targetUserId: string;
  readonly search: string | null;
  readonly status: GestaoF03CatalogoFiltro["status"];
  readonly page: number;
}

interface StoredReview {
  readonly review: GestaoF09Revisao;
  readonly payload: {
    readonly agentId?: string;
    readonly userId?: string;
    readonly status?: "active" | "blocked";
  };
  readonly expiresAtMs: number;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const encodeCursor = (cursor: CatalogCursorV1): string =>
  Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");

const decodeCursor = (value: string): CatalogCursorV1 | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (record.v !== 1) {
      return null;
    }
    if (typeof record.adminUserId !== "string" || record.adminUserId.length < 1) {
      return null;
    }
    if (typeof record.targetUserId !== "string" || record.targetUserId.length < 1) {
      return null;
    }
    if (record.search !== null && typeof record.search !== "string") {
      return null;
    }
    if (record.status !== null && record.status !== "active" && record.status !== "inactive") {
      return null;
    }
    if (typeof record.page !== "number" || !Number.isInteger(record.page) || record.page < 1) {
      return null;
    }
    return {
      v: 1,
      adminUserId: record.adminUserId,
      targetUserId: record.targetUserId,
      search: record.search,
      status: record.status,
      page: record.page,
    };
  } catch {
    return null;
  }
};

export class GestaoAdmin {
  private readonly reviews = new Map<string, StoredReview>();

  constructor(
    private readonly hub: GestaoAdminHubPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async session(accessToken: string): Promise<GestaoF09Sessao> {
    const session = await this.hub.resolveSession(accessToken);
    if (!session) {
      throw this.auth("Sessão ausente.");
    }
    return this.requireCurrentAdmin(session);
  }

  async listUserAgents(
    session: GestaoF09Sessao,
    targetUserId: string,
    input: {
      readonly search?: string;
      readonly status?: GestaoF03CatalogoFiltro["status"];
      readonly page?: number;
      readonly pageSize?: number;
      readonly cursor?: string;
    },
  ): Promise<GestaoF09Pagina<GestaoF03CatalogoProjecao>> {
    this.requireScope(session, "users");
    const search = input.search?.trim() ? input.search.trim() : null;
    const status = input.status ?? null;
    let page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, input.pageSize ?? DEFAULT_PAGE_SIZE));
    if (input.cursor) {
      const decoded = decodeCursor(input.cursor);
      if (
        decoded?.adminUserId !== session.userId ||
        decoded.targetUserId !== targetUserId ||
        decoded.search !== search ||
        decoded.status !== status
      ) {
        throw this.forbidden("Cursor de outro titular.");
      }
      page = decoded.page;
    }
    const result = await this.hub.listUserAgents(targetUserId, { search, status, page, pageSize });
    const hasNext = page * pageSize < result.total;
    const current: CatalogCursorV1 = {
      v: 1,
      adminUserId: session.userId,
      targetUserId,
      search,
      status,
      page,
    };
    const next: CatalogCursorV1 | null = hasNext ? { ...current, page: page + 1 } : null;
    return {
      items: result.items,
      count: result.items.length,
      total: result.total,
      page,
      pageSize,
      cursor: encodeCursor(current),
      nextCursor: next ? encodeCursor(next) : null,
    };
  }

  async previewDeactivate(
    session: GestaoF09Sessao,
    agentId: string,
  ): Promise<{ readonly review: GestaoF09Revisao; readonly impact: GestaoF09Impacto }> {
    this.requireScope(session, "catalog");
    const impact = await this.hub.previewDeactivate(agentId);
    if (impact === "missing") {
      throw this.notFound("Agente ausente.");
    }
    const review = this.storeReview(session, "deactivate_agent", { agentId });
    return { review, impact };
  }

  async confirmDeactivate(
    session: GestaoF09Sessao,
    agentId: string,
    reviewId: string,
  ): Promise<GestaoF09Impacto> {
    this.requireScope(session, "catalog");
    this.consumeReview(session, reviewId, "deactivate_agent", { agentId });
    const result = await this.hub.deactivateAgent(agentId);
    if (result === "missing") {
      throw this.notFound("Agente ausente.");
    }
    return result;
  }

  async previewUserStatus(
    session: GestaoF09Sessao,
    userId: string,
    status: "active" | "blocked",
  ): Promise<{
    readonly review: GestaoF09Revisao;
    readonly current: GestaoF09AccountStatus;
    readonly origin: GestaoF09StatusOrigem | null;
  }> {
    this.requireScope(session, "users");
    const current = await this.hub.readUserStatus(userId);
    if (!current) {
      throw this.notFound("Usuário ausente.");
    }
    if (status === "active") {
      this.assertReactivationAllowed(current.origin, current.status);
    }
    const review = this.storeReview(session, "user_status", { userId, status });
    return { review, current: current.status, origin: current.origin };
  }

  async confirmUserStatus(
    session: GestaoF09Sessao,
    userId: string,
    status: "active" | "blocked",
    reviewId: string,
  ): Promise<{ readonly status: GestaoF09AccountStatus }> {
    this.requireScope(session, "users");
    this.consumeReview(session, reviewId, "user_status", { userId, status });
    if (status === "blocked") {
      const blocked = await this.hub.blockUser({
        targetUserId: userId,
        actorUserId: session.userId,
        actorRole: session.role,
      });
      if (blocked === "missing") {
        throw this.notFound("Usuário ausente.");
      }
      if (blocked === "forbidden") {
        throw this.forbidden("Papel atual recusado.");
      }
      return { status: blocked.status };
    }
    const reactivated = await this.hub.reactivateUser({
      targetUserId: userId,
      actorUserId: session.userId,
      actorRole: session.role,
    });
    if (reactivated === "missing") {
      throw this.notFound("Usuário ausente.");
    }
    if (reactivated === "forbidden") {
      throw this.forbidden("Papel atual recusado.");
    }
    if (reactivated === "not_blocked") {
      throw this.conflict("Somente conta bloqueada pode ser reativada.");
    }
    if (reactivated === "pending_origin") {
      throw this.conflict("Cadastro pendente não se torna aprovado.");
    }
    if (reactivated === "rejected_origin") {
      throw this.conflict("Cadastro recusado não se torna aprovado.");
    }
    if (reactivated === "unknown_origin") {
      throw this.conflict("Reativação exige prova de conta antes ativa.");
    }
    return { status: reactivated.status };
  }

  async metricsSummary(session: GestaoF09Sessao): Promise<GestaoF09MetricasResumo> {
    this.requireScope(session, "metrics");
    return this.hub.metricsSummary();
  }

  async metricsPrometheus(session: GestaoF09Sessao): Promise<string> {
    this.requireScope(session, "metrics");
    return this.hub.metricsPrometheus();
  }

  private async requireCurrentAdmin(session: GestaoF09Sessao): Promise<GestaoF09Sessao> {
    const current = await this.hub.currentRole(session.userId);
    if (!current || !current.admin || current.role !== "admin") {
      throw this.roleLost("Admin atual exigido.");
    }
    return {
      ...session,
      admin: current.admin,
      role: current.role,
      authorityVersion: current.authorityVersion,
    };
  }

  private requireScope(session: GestaoF09Sessao, scope: GestaoF09Scope): void {
    if (!session.scopes.includes(scope)) {
      throw this.forbidden("Alcance do token insuficiente.");
    }
  }

  private storeReview(
    session: GestaoF09Sessao,
    kind: GestaoF09Revisao["kind"],
    payload: StoredReview["payload"],
  ): GestaoF09Revisao {
    const now = this.now();
    const reviewId = randomUUID();
    const expiresAtMs = now.getTime() + GESTAO_F09_REVIEW_TTL_MS;
    const review: GestaoF09Revisao = {
      reviewId,
      kind,
      actorUserId: session.userId,
      actorRole: session.role,
      actorAuthorityVersion: session.authorityVersion,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
    this.reviews.set(reviewId, { review, payload, expiresAtMs });
    return review;
  }

  private consumeReview(
    session: GestaoF09Sessao,
    reviewId: string,
    kind: GestaoF09Revisao["kind"],
    payload: StoredReview["payload"],
  ): void {
    const stored = this.reviews.get(reviewId);
    if (!stored) {
      throw this.conflict("Revisão ausente ou já consumida.");
    }
    if (stored.expiresAtMs <= this.now().getTime()) {
      this.reviews.delete(reviewId);
      throw this.conflict("Revisão expirada.");
    }
    if (stored.review.kind !== kind) {
      throw this.conflict("Revisão obsoleta.");
    }
    if (stored.review.actorUserId !== session.userId) {
      throw this.forbidden("Revisão de outro autor.");
    }
    if (stored.review.actorRole !== session.role) {
      throw this.roleLost("Mudança de papel invalida a revisão pendente.");
    }
    if (stored.review.actorAuthorityVersion !== session.authorityVersion) {
      throw this.conflict("Revisão obsoleta.");
    }
    if (stored.payload.agentId !== payload.agentId || stored.payload.userId !== payload.userId) {
      throw this.conflict("Revisão obsoleta.");
    }
    if (payload.status !== undefined && stored.payload.status !== payload.status) {
      throw this.conflict("Revisão obsoleta.");
    }
    this.reviews.delete(reviewId);
  }

  private assertReactivationAllowed(
    origin: { readonly fromStatus: GestaoF09AccountStatus | "unknown" } | null,
    current: GestaoF09AccountStatus,
  ): void {
    if (current !== "blocked") {
      throw this.conflict("Somente conta bloqueada pode ser reativada.");
    }
    if (origin === null || origin.fromStatus === "unknown") {
      throw this.conflict("Reativação exige prova de conta antes ativa.");
    }
    if (origin.fromStatus === "pending") {
      throw this.conflict("Cadastro pendente não se torna aprovado.");
    }
    if (origin.fromStatus === "rejected") {
      throw this.conflict("Cadastro recusado não se torna aprovado.");
    }
    if (origin.fromStatus !== "active") {
      throw this.conflict("Reativação exige prova de conta antes ativa.");
    }
  }

  private auth(message: string): GestaoFailure {
    return new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), message);
  }

  private forbidden(message: string): GestaoFailure {
    return new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), message);
  }

  private roleLost(message: string): GestaoFailure {
    return new GestaoFailure("GESTAO_ROLE_LOST", 403, randomUUID(), message);
  }

  private notFound(message: string): GestaoFailure {
    return new GestaoFailure("GESTAO_VALIDATION", 404, randomUUID(), message);
  }

  private conflict(message: string): GestaoFailure {
    return new GestaoFailure("GESTAO_VERSION_CONFLICT", 409, randomUUID(), message);
  }
}
