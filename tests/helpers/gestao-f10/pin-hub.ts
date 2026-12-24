import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type {
  GestaoAgentLoginInput,
  GestaoHubProfileRefusal,
  GestaoHubRecoverRefusal,
  GestaoInstalacaoHubPort,
  GestaoProfilePatchInput,
  GestaoRecoverInput,
} from "../../../src/domain/ports/gestao-instalacao.port.js";
import type {
  GestaoAgentSessao,
  GestaoAgenteOriginal,
  GestaoLimpezaProvisoria,
  GestaoLoginInstalacao,
  GestaoOwnerSessao,
  GestaoPerfilInstalacao,
  GestaoRegistroInstalacao,
  GestaoRotacaoResultado,
} from "../../../src/domain/persona-v2/gestao/instalacao.js";

const opaque = (): string => randomBytes(24).toString("base64url");
const digest = (secret: string): string => createHash("sha256").update(secret).digest("hex");

interface OwnerUser {
  readonly userId: string;
  readonly email: string;
  readonly password: string;
  readonly role: "user" | "admin";
  readonly accessToken: string;
}

interface AgentRow {
  readonly agentId: string;
  readonly ownerUserId: string;
  status: "active" | "inactive";
  installationVersion: number;
  installationId: string | null;
  installationHash: string | null;
  profileVersion: number;
  reserved: boolean;
  connectedOnThisInstance: boolean;
  registered: boolean;
}

interface AgentToken {
  readonly userId: string;
  readonly agentId: string;
  readonly accessToken: string;
}

const secretsEqual = (left: string, right: string): boolean => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * In-memory hub for F10. Does not implement F02 source recover, F03 production
 * catalog, F09 admin, live sockets or Windows plug_agente.
 */
export class GestaoF10PinHub implements GestaoInstalacaoHubPort {
  readonly owners = new Map<string, OwnerUser>();
  readonly agents = new Map<string, AgentRow>();
  readonly agentTokens = new Map<string, AgentToken>();
  fonteRecoverCalls = 0;
  restAdapterUsed = false;
  lastCleanup: GestaoLimpezaProvisoria = "not_requested";

  seedOwner(input: { readonly email: string; readonly password: string }): OwnerUser {
    const user: OwnerUser = {
      userId: randomUUID(),
      email: input.email,
      password: input.password,
      role: "user",
      accessToken: opaque(),
    };
    this.owners.set(user.accessToken, user);
    return user;
  }

  seedAgent(input: {
    readonly ownerUserId: string;
    readonly installationVersion?: number;
    readonly profileVersion?: number;
    readonly status?: "active" | "inactive";
    readonly reserved?: boolean;
    readonly registered?: boolean;
  }): AgentRow {
    const agent: AgentRow = {
      agentId: randomUUID(),
      ownerUserId: input.ownerUserId,
      status: input.status ?? "active",
      installationVersion: input.installationVersion ?? 0,
      installationId: null,
      installationHash: null,
      profileVersion: input.profileVersion ?? 0,
      reserved: input.reserved ?? false,
      connectedOnThisInstance: false,
      registered: input.registered ?? false,
    };
    this.agents.set(agent.agentId, agent);
    return agent;
  }

  markRegistered(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (agent) {
      agent.registered = true;
    }
  }

  markReserved(agentId: string, reserved: boolean): void {
    const agent = this.agents.get(agentId);
    if (agent) {
      agent.reserved = reserved;
    }
  }

  async resolveOwnerSession(accessToken: string): Promise<GestaoOwnerSessao | null> {
    const owner = this.owners.get(accessToken);
    return owner ? { userId: owner.userId, role: owner.role } : null;
  }

  async resolveAgentSession(accessToken: string): Promise<GestaoAgentSessao | null> {
    const token = this.agentTokens.get(accessToken);
    return token ? { userId: token.userId, agentId: token.agentId, role: "agent" } : null;
  }

  async reauthenticateOwner(userId: string, password: string): Promise<boolean> {
    const owner = [...this.owners.values()].find((row) => row.userId === userId);
    return owner !== undefined && secretsEqual(owner.password, password);
  }

  async readOwnedAgent(
    userId: string,
    agentId: string,
  ): Promise<GestaoAgenteOriginal | "forbidden"> {
    const agent = this.agents.get(agentId);
    if (agent?.ownerUserId !== userId) {
      return "forbidden";
    }
    return {
      agentId: agent.agentId,
      ownerUserId: agent.ownerUserId,
      status: agent.status,
      installationVersion: agent.installationVersion,
      profileVersion: agent.profileVersion,
      reserved: agent.reserved,
      connectedOnThisInstance: agent.connectedOnThisInstance,
    };
  }

  async recoverInstallation(
    input: GestaoRecoverInput,
  ): Promise<GestaoRotacaoResultado | GestaoHubRecoverRefusal> {
    const agent = this.agents.get(input.agentId);
    if (agent?.ownerUserId !== input.ownerUserId || agent?.status !== "active") {
      return "forbidden";
    }
    if (!(await this.reauthenticateOwner(input.ownerUserId, input.password))) {
      return "forbidden";
    }
    if (agent.reserved) {
      return "reserva_ativa";
    }
    const nextVersion = input.expectedInstallationVersion + 1;
    if (
      agent.installationVersion === nextVersion &&
      agent.installationId === input.installationId &&
      agent.installationHash === digest(input.installationSecret)
    ) {
      return this.toRotation(agent, "not_requested");
    }
    if (agent.installationVersion !== input.expectedInstallationVersion) {
      return "instalacao_alterada";
    }
    agent.installationVersion = nextVersion;
    agent.installationId = input.installationId;
    agent.installationHash = digest(input.installationSecret);
    this.lastCleanup = input.provisional ? "pending" : "not_requested";
    return this.toRotation(agent, this.lastCleanup);
  }

  async loginInstallation(
    input: GestaoAgentLoginInput,
  ): Promise<GestaoLoginInstalacao | "forbidden"> {
    const owner = [...this.owners.values()].find((row) => row.email === input.email);
    if (!owner || !secretsEqual(owner.password, input.password)) {
      return "forbidden";
    }
    const agent = this.agents.get(input.agentId);
    if (agent?.ownerUserId !== owner.userId) {
      return "forbidden";
    }
    if (agent.installationVersion > 0) {
      if (!input.installationId || !input.installationSecret) {
        return "forbidden";
      }
      if (
        agent.installationId !== input.installationId ||
        agent.installationHash !== digest(input.installationSecret)
      ) {
        return "forbidden";
      }
    }
    const accessToken = opaque();
    this.agentTokens.set(accessToken, {
      userId: owner.userId,
      agentId: agent.agentId,
      accessToken,
    });
    this.lastAgentAccessToken = accessToken;
    return { agentId: agent.agentId, loggedIn: true, registered: agent.registered };
  }

  lastAgentAccessToken = "";

  async readRegistration(agentId: string): Promise<GestaoRegistroInstalacao> {
    const agent = this.agents.get(agentId);
    return {
      agentId,
      registered: agent?.registered ?? false,
      ownerUserId: agent?.registered ? (agent.ownerUserId ?? null) : null,
    };
  }

  async patchProfile(
    accessToken: string,
    input: GestaoProfilePatchInput,
  ): Promise<GestaoPerfilInstalacao | GestaoHubProfileRefusal> {
    const session = this.agentTokens.get(accessToken);
    if (!session) {
      return this.owners.has(accessToken) ? "identidade_nao_agent" : "forbidden";
    }
    if (session.agentId !== input.agentId) {
      return "forbidden";
    }
    const agent = this.agents.get(input.agentId);
    if (!agent) {
      return "forbidden";
    }
    if (input.expectedProfileVersion !== agent.profileVersion) {
      return "revisao_perfil_antiga";
    }
    agent.profileVersion += 1;
    return {
      agentId: agent.agentId,
      identity: "agent",
      profileVersion: agent.profileVersion,
      installationVersion: agent.installationVersion,
    };
  }

  async lastProvisionalCleanup(_agentId: string): Promise<GestaoLimpezaProvisoria> {
    return this.lastCleanup;
  }

  private toRotation(agent: AgentRow, cleanup: GestaoLimpezaProvisoria): GestaoRotacaoResultado {
    return {
      kind: "rotacao",
      agentId: agent.agentId,
      installationId: agent.installationId ?? "",
      installationVersion: agent.installationVersion,
      rotated: true,
      registered: false,
      profileSynced: false,
      sourceUsageRestored: false,
      provisionalCleanup: cleanup,
    };
  }
}
