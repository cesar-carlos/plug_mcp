import { randomBytes, randomUUID } from "node:crypto";
import type {
  GestaoAgenteConectado,
  GestaoAgenteProprio,
  GestaoCatalogoDetalhe,
  GestaoCatalogoFiltro,
  GestaoCatalogoItem,
  GestaoCatalogoScope,
  GestaoCatalogoSessao,
} from "../../../src/domain/persona-v2/gestao/catalogo.js";
import type { GestaoCatalogoHubPort } from "../../../src/domain/ports/gestao-catalogo.port.js";

const opaque = (): string => randomBytes(24).toString("base64url");

interface CatalogAgent {
  readonly agentId: string;
  readonly ownerUserId: string;
  readonly name: string;
  readonly status: "active" | "inactive";
  readonly installationVersion: number;
}

interface CatalogUser {
  readonly userId: string;
  readonly admin: boolean;
  readonly accessToken: string;
}

const paginate = <T>(items: readonly T[], page: number, pageSize: number): readonly T[] => {
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
};

/**
 * In-memory hub for F03. Does not implement F02 REST, conferir, tombstone,
 * ClientAgentAccess or recover-installation.
 */
export class GestaoF03PinHub implements GestaoCatalogoHubPort {
  readonly users = new Map<string, CatalogUser>();
  readonly agents = new Map<string, CatalogAgent>();
  readonly connectedThisInstance = new Set<string>();
  readonly connectedOtherReplica = new Set<string>();
  readonly clientAgentAccess: readonly unknown[] = [];
  recoverInstallationCalls = 0;
  restAdapterUsed = false;

  seedUser(admin: boolean): CatalogUser {
    const user: CatalogUser = {
      userId: randomUUID(),
      admin,
      accessToken: opaque(),
    };
    this.users.set(user.accessToken, user);
    return user;
  }

  seedAgent(input: {
    readonly ownerUserId: string;
    readonly name: string;
    readonly status?: "active" | "inactive";
  }): CatalogAgent {
    const agent: CatalogAgent = {
      agentId: randomUUID(),
      ownerUserId: input.ownerUserId,
      name: input.name,
      status: input.status ?? "active",
      installationVersion: 1,
    };
    this.agents.set(agent.agentId, agent);
    return agent;
  }

  markConnectedHere(agentId: string): void {
    this.connectedThisInstance.add(agentId);
  }

  markConnectedOtherReplica(agentId: string): void {
    this.connectedOtherReplica.add(agentId);
  }

  async resolveSession(accessToken: string): Promise<GestaoCatalogoSessao | null> {
    const user = this.users.get(accessToken);
    return user ? { userId: user.userId, admin: user.admin } : null;
  }

  async listOwnedAgents(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<{ readonly items: readonly GestaoAgenteProprio[]; readonly total: number }> {
    const owned = [...this.agents.values()]
      .filter((agent) => agent.ownerUserId === userId)
      .map((agent) => this.toOwned(agent));
    return { items: paginate(owned, page, pageSize), total: owned.length };
  }

  async listCatalog(
    userId: string,
    scope: GestaoCatalogoScope,
    filter: Omit<GestaoCatalogoFiltro, "cursor" | "scope">,
  ): Promise<{ readonly items: readonly GestaoCatalogoItem[]; readonly total: number }> {
    const visible = this.visibleAgents(userId, scope).filter((agent) => {
      if (filter.status && agent.status !== filter.status) {
        return false;
      }
      if (filter.search && !agent.name.toLowerCase().includes(filter.search.toLowerCase())) {
        return false;
      }
      return true;
    });
    const items = paginate(visible, filter.page, filter.pageSize).map((agent) =>
      this.toCatalogItem(agent),
    );
    return { items, total: visible.length };
  }

  async getCatalogAgent(
    userId: string,
    scope: GestaoCatalogoScope,
    agentId: string,
  ): Promise<GestaoCatalogoDetalhe | "forbidden" | "missing"> {
    const agent = this.agents.get(agentId);
    if (!agent) {
      return "missing";
    }
    if (scope === "personal" && agent.ownerUserId !== userId) {
      return "forbidden";
    }
    if (scope === "global") {
      const user = [...this.users.values()].find((row) => row.userId === userId);
      if (!user?.admin && agent.ownerUserId !== userId) {
        return "forbidden";
      }
    }
    const item = this.toCatalogItem(agent);
    return { ...item, inactive: agent.status === "inactive" };
  }

  async listConnected(
    userId: string,
    scope: GestaoCatalogoScope,
    page: number,
    pageSize: number,
  ): Promise<{ readonly items: readonly GestaoAgenteConectado[]; readonly total: number }> {
    const visibleIds = new Set(this.visibleAgents(userId, scope).map((agent) => agent.agentId));
    const connected = [...this.connectedThisInstance]
      .filter((agentId) => visibleIds.has(agentId))
      .map((agentId) => this.toConnected(agentId));
    return { items: paginate(connected, page, pageSize), total: connected.length };
  }

  private visibleAgents(userId: string, scope: GestaoCatalogoScope): readonly CatalogAgent[] {
    const all = [...this.agents.values()];
    if (scope === "global") {
      const user = [...this.users.values()].find((row) => row.userId === userId);
      if (user?.admin) {
        return all;
      }
    }
    return all.filter((agent) => agent.ownerUserId === userId);
  }

  private toOwned(agent: CatalogAgent): GestaoAgenteProprio {
    return {
      agentId: agent.agentId,
      name: agent.name,
      status: agent.status,
      installationVersion: agent.installationVersion,
    };
  }

  private toCatalogItem(agent: CatalogAgent): GestaoCatalogoItem {
    return {
      agentId: agent.agentId,
      name: agent.name,
      status: agent.status,
      connectionObservedOnThisInstance: this.connectedThisInstance.has(agent.agentId),
    };
  }

  private toConnected(agentId: string): GestaoAgenteConectado {
    return {
      agentId,
      connectedAt: "2026-12-22T00:00:00.000Z",
      lastSeenAt: "2026-12-22T00:00:00.000Z",
      connectionObservedOnThisInstance: true,
    };
  }
}
