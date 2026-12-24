/** F09 global administration and metrics. Isolated compose only. */

export const GESTAO_F09_PORT = 5378 as const;

export const GESTAO_F09_REVIEW_TTL_MS = 15 * 60 * 1000;

export type GestaoF09Scope = "users" | "catalog" | "metrics";

export type GestaoF09Role = "user" | "admin";

export type GestaoF09AccountStatus = "pending" | "active" | "rejected" | "blocked";

/**
 * F03 contract filters and projection. F09 reuses these shapes for Admin
 * listings; it does not copy F03 catalog listing or recover-installation.
 */
export type GestaoCatalogoStatus = "active" | "inactive";

export interface GestaoF03CatalogoFiltro {
  readonly search: string | null;
  readonly status: GestaoCatalogoStatus | null;
  readonly page: number;
  readonly pageSize: number;
  readonly cursor: string | null;
}

export interface GestaoF03CatalogoProjecao {
  readonly agentId: string;
  readonly name: string;
  readonly status: GestaoCatalogoStatus;
  readonly connectionObservedOnThisInstance: boolean;
}

export interface GestaoF09Sessao {
  readonly userId: string;
  readonly admin: boolean;
  readonly role: GestaoF09Role;
  readonly authorityVersion: number;
  readonly scopes: readonly GestaoF09Scope[];
}

export interface GestaoF09Pagina<T> {
  readonly items: readonly T[];
  readonly count: number;
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly cursor: string | null;
  readonly nextCursor: string | null;
}

export interface GestaoF09StatusOrigem {
  readonly fromStatus: GestaoF09AccountStatus | "unknown";
  readonly actorUserId: string;
  readonly actorRole: GestaoF09Role;
  readonly recordedAt: string;
}

export interface GestaoF09Impacto {
  readonly agentId: string;
  readonly status: GestaoCatalogoStatus;
  readonly ownerBindings: number;
  readonly clientBindings: number;
  readonly preserved: true;
}

export interface GestaoF09Revisao {
  readonly reviewId: string;
  readonly kind: "deactivate_agent" | "user_status";
  readonly actorUserId: string;
  readonly actorRole: GestaoF09Role;
  readonly actorAuthorityVersion: number;
  readonly expiresAt: string;
}

export interface GestaoF09MetricasResumo {
  readonly collectedAt: string;
  readonly processAlive: true;
  readonly counters: {
    readonly usersBlocked: number;
    readonly agentsInactive: number;
    readonly reviewsPending: number;
  };
}

export const GESTAO_F09_PROMETHEUS_HELP = [
  "# HELP gestao_f09_users_blocked Blocked user accounts known to this isolated process.",
  "# TYPE gestao_f09_users_blocked gauge",
  "# HELP gestao_f09_agents_inactive Logically inactive catalog agents.",
  "# TYPE gestao_f09_agents_inactive gauge",
  "# HELP gestao_f09_reviews_pending Human confirmations not yet consumed.",
  "# TYPE gestao_f09_reviews_pending gauge",
] as const;

export const GESTAO_F09_PIN_GAPS = [
  "PRISMA_TWO_REPLICAS_NOT_AVAILABLE",
  "NO_H024_RECOVER_INSTALLATION",
  "NO_LIVE_SOCKET_F04",
  "NO_F04_IN_PRODUCTION",
  "NO_MCP_GESTAO_TOOLS",
  "NO_F07_ACTIONS",
  "NO_F08_SQL",
] as const;

export type GestaoF09PinGap = (typeof GESTAO_F09_PIN_GAPS)[number];
