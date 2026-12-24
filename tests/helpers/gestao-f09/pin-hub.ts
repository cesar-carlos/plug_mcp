import { randomUUID } from "node:crypto";
import {
  GESTAO_F09_PROMETHEUS_HELP,
  type GestaoCatalogoStatus,
  type GestaoF03CatalogoFiltro,
  type GestaoF03CatalogoProjecao,
  type GestaoF09AccountStatus,
  type GestaoF09Impacto,
  type GestaoF09MetricasResumo,
  type GestaoF09Scope,
  type GestaoF09Sessao,
  type GestaoF09StatusOrigem,
} from "../../../src/domain/persona-v2/gestao/admin.js";
import type { GestaoAdminHubPort } from "../../../src/domain/ports/gestao-admin.port.js";

interface StoredUser {
  status: GestaoF09AccountStatus;
  role: GestaoF09Sessao["role"];
  admin: boolean;
  authorityVersion: number;
  origin: GestaoF09StatusOrigem | null;
}

interface StoredAgent {
  readonly agentId: string;
  readonly name: string;
  status: GestaoCatalogoStatus;
  readonly ownerUserId: string;
  readonly lastLoginUserId: string | null;
  observedHere: boolean;
}

interface StoredBinding {
  readonly userId: string;
  readonly agentId: string;
}

interface StoredClientBinding {
  readonly clientId: string;
  readonly agentId: string;
}

/**
 * In-memory hub for F09. Ownership is AgentIdentity, never last login.
 * Observation is declared; live F04 sockets are not assumed.
 */
export class GestaoF09PinHub implements GestaoAdminHubPort {
  readonly sessions = new Map<string, GestaoF09Sessao>();
  readonly users = new Map<string, StoredUser>();
  readonly agents = new Map<string, StoredAgent>();
  readonly ownerBindings: StoredBinding[] = [];
  readonly clientBindings: StoredClientBinding[] = [];
  recoverInstallationCalls = 0;
  liveSocketLookups = 0;
  restAdapterUsed = false;

  seedAdmin(scopes: readonly GestaoF09Scope[]): {
    readonly userId: string;
    readonly accessToken: string;
  } {
    const userId = randomUUID();
    this.users.set(userId, {
      status: "active",
      role: "admin",
      admin: true,
      authorityVersion: 1,
      origin: null,
    });
    const accessToken = `admin-${userId}-${scopes.join(".")}`;
    this.sessions.set(accessToken, {
      userId,
      admin: true,
      role: "admin",
      authorityVersion: 1,
      scopes,
    });
    return { userId, accessToken };
  }

  extraToken(userId: string, scopes: readonly GestaoF09Scope[]): string {
    const user = this.users.get(userId);
    if (!user) {
      throw new Error("user missing");
    }
    const accessToken = `admin-${userId}-${scopes.join(".")}-${randomUUID()}`;
    this.sessions.set(accessToken, {
      userId,
      admin: user.admin,
      role: user.role,
      authorityVersion: user.authorityVersion,
      scopes,
    });
    return accessToken;
  }

  seedUser(status: GestaoF09AccountStatus = "active"): { readonly userId: string } {
    const userId = randomUUID();
    this.users.set(userId, {
      status,
      role: "user",
      admin: false,
      authorityVersion: 1,
      origin: null,
    });
    return { userId };
  }

  seedAgent(input: {
    readonly ownerUserId: string;
    readonly name: string;
    readonly status?: GestaoCatalogoStatus;
    readonly lastLoginUserId?: string | null;
    readonly observedHere?: boolean;
  }): StoredAgent {
    const agent: StoredAgent = {
      agentId: randomUUID(),
      name: input.name,
      status: input.status ?? "active",
      ownerUserId: input.ownerUserId,
      lastLoginUserId: input.lastLoginUserId ?? null,
      observedHere: input.observedHere === true,
    };
    this.agents.set(agent.agentId, agent);
    this.ownerBindings.push({ userId: input.ownerUserId, agentId: agent.agentId });
    return agent;
  }

  bindClient(clientId: string, agentId: string): void {
    this.clientBindings.push({ clientId, agentId });
  }

  demoteAdmin(userId: string): void {
    const user = this.users.get(userId);
    if (!user) {
      return;
    }
    user.role = "user";
    user.admin = false;
    user.authorityVersion += 1;
  }

  async resolveSession(accessToken: string): Promise<GestaoF09Sessao | null> {
    return this.sessions.get(accessToken) ?? null;
  }

  async currentRole(userId: string): Promise<GestaoF09Sessao | null> {
    const user = this.users.get(userId);
    if (!user) {
      return null;
    }
    return {
      userId,
      admin: user.admin,
      role: user.role,
      authorityVersion: user.authorityVersion,
      scopes: [],
    };
  }

  async listUserAgents(
    targetUserId: string,
    filter: Omit<GestaoF03CatalogoFiltro, "cursor">,
  ): Promise<{ readonly items: readonly GestaoF03CatalogoProjecao[]; readonly total: number }> {
    const ownedIds = new Set(
      this.ownerBindings.filter((row) => row.userId === targetUserId).map((row) => row.agentId),
    );
    const matched = [...this.agents.values()].filter((agent) => {
      if (!ownedIds.has(agent.agentId)) {
        return false;
      }
      if (filter.status !== null && agent.status !== filter.status) {
        return false;
      }
      if (
        filter.search !== null &&
        !agent.name.toLowerCase().includes(filter.search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
    const total = matched.length;
    const start = (filter.page - 1) * filter.pageSize;
    const items = matched.slice(start, start + filter.pageSize).map((agent) => ({
      agentId: agent.agentId,
      name: agent.name,
      status: agent.status,
      connectionObservedOnThisInstance: agent.observedHere,
    }));
    return { items, total };
  }

  async previewDeactivate(agentId: string): Promise<GestaoF09Impacto | "missing"> {
    return this.impact(agentId);
  }

  async deactivateAgent(agentId: string): Promise<GestaoF09Impacto | "missing"> {
    const agent = this.agents.get(agentId);
    if (!agent) {
      return "missing";
    }
    agent.status = "inactive";
    return this.impact(agentId);
  }

  async readUserStatus(userId: string): Promise<{
    readonly status: GestaoF09AccountStatus;
    readonly origin: GestaoF09StatusOrigem | null;
  } | null> {
    const user = this.users.get(userId);
    if (!user) {
      return null;
    }
    return { status: user.status, origin: user.origin };
  }

  async blockUser(input: {
    readonly targetUserId: string;
    readonly actorUserId: string;
    readonly actorRole: GestaoF09Sessao["role"];
  }): Promise<{ readonly status: GestaoF09AccountStatus } | "missing" | "forbidden"> {
    const actor = this.users.get(input.actorUserId);
    if (actor?.role !== "admin" || input.actorRole !== "admin") {
      return "forbidden";
    }
    const user = this.users.get(input.targetUserId);
    if (!user) {
      return "missing";
    }
    if (user.status !== "blocked") {
      user.origin = {
        fromStatus: user.status,
        actorUserId: input.actorUserId,
        actorRole: actor.role,
        recordedAt: new Date().toISOString(),
      };
      user.status = "blocked";
      user.authorityVersion += 1;
    }
    return { status: user.status };
  }

  async reactivateUser(input: {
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
  > {
    const actor = this.users.get(input.actorUserId);
    if (actor?.role !== "admin" || input.actorRole !== "admin") {
      return "forbidden";
    }
    const user = this.users.get(input.targetUserId);
    if (!user) {
      return "missing";
    }
    if (user.status !== "blocked") {
      return "not_blocked";
    }
    const from = user.origin?.fromStatus ?? "unknown";
    if (from === "pending") {
      return "pending_origin";
    }
    if (from === "rejected") {
      return "rejected_origin";
    }
    if (from !== "active") {
      return "unknown_origin";
    }
    user.status = "active";
    user.origin = null;
    user.authorityVersion += 1;
    return { status: "active" };
  }

  markUnknownHistory(userId: string): void {
    const user = this.users.get(userId);
    if (!user) {
      return;
    }
    user.status = "blocked";
    user.origin = null;
  }

  async metricsSummary(): Promise<GestaoF09MetricasResumo> {
    return {
      collectedAt: new Date().toISOString(),
      processAlive: true,
      counters: this.counters(),
    };
  }

  async metricsPrometheus(): Promise<string> {
    const counts = this.counters();
    return [
      ...GESTAO_F09_PROMETHEUS_HELP,
      `gestao_f09_users_blocked ${counts.usersBlocked}`,
      `gestao_f09_agents_inactive ${counts.agentsInactive}`,
      `gestao_f09_reviews_pending ${counts.reviewsPending}`,
      "",
    ].join("\n");
  }

  private impact(agentId: string): GestaoF09Impacto | "missing" {
    const agent = this.agents.get(agentId);
    if (!agent) {
      return "missing";
    }
    return {
      agentId,
      status: agent.status,
      ownerBindings: this.ownerBindings.filter((row) => row.agentId === agentId).length,
      clientBindings: this.clientBindings.filter((row) => row.agentId === agentId).length,
      preserved: true,
    };
  }

  private counters(): GestaoF09MetricasResumo["counters"] {
    return {
      usersBlocked: [...this.users.values()].filter((user) => user.status === "blocked").length,
      agentsInactive: [...this.agents.values()].filter((agent) => agent.status === "inactive")
        .length,
      reviewsPending: 0,
    };
  }
}
