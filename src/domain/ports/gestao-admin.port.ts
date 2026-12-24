import type {
  GestaoCatalogoStatus,
  GestaoF03CatalogoFiltro,
  GestaoF03CatalogoProjecao,
  GestaoF09AccountStatus,
  GestaoF09Impacto,
  GestaoF09MetricasResumo,
  GestaoF09Sessao,
  GestaoF09StatusOrigem,
} from "../persona-v2/gestao/admin.js";

export interface GestaoAdminHubPort {
  resolveSession(accessToken: string): Promise<GestaoF09Sessao | null>;
  currentRole(userId: string): Promise<GestaoF09Sessao | null>;
  listUserAgents(
    targetUserId: string,
    filter: Omit<GestaoF03CatalogoFiltro, "cursor">,
  ): Promise<{ readonly items: readonly GestaoF03CatalogoProjecao[]; readonly total: number }>;
  previewDeactivate(agentId: string): Promise<GestaoF09Impacto | "missing">;
  deactivateAgent(agentId: string): Promise<GestaoF09Impacto | "missing">;
  readUserStatus(userId: string): Promise<{
    readonly status: GestaoF09AccountStatus;
    readonly origin: GestaoF09StatusOrigem | null;
  } | null>;
  blockUser(input: {
    readonly targetUserId: string;
    readonly actorUserId: string;
    readonly actorRole: GestaoF09Sessao["role"];
  }): Promise<{ readonly status: GestaoF09AccountStatus } | "missing" | "forbidden">;
  reactivateUser(input: {
    readonly targetUserId: string;
    readonly actorUserId: string;
    readonly actorRole: GestaoF09Sessao["role"];
  }): Promise<
    | { readonly status: "active" }
    | "missing"
    | "forbidden"
    | "pending_origin"
    | "rejected_origin"
    | "unknown_origin"
    | "not_blocked"
  >;
  metricsSummary(): Promise<GestaoF09MetricasResumo>;
  metricsPrometheus(): Promise<string>;
}

export type { GestaoCatalogoStatus, GestaoF03CatalogoProjecao };
