import { createHash, randomUUID } from "node:crypto";
import type {
  AgentAccessStatus,
  ClientTokenPolicy,
  PlugHubTokens,
  PlugServerGatewayPort,
  RequestAgentAccessResult,
  SqlExecuteResult,
} from "../../../src/domain/ports/plug-server-gateway.port.js";
import { GestaoQ01Barriers } from "./barriers.js";
import { GestaoQ01EmailCapture } from "./email-capture.js";
import { GestaoQ01ControllableAgent } from "./controllable-agent.js";
import {
  GESTAO_Q01_AGENTS,
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_USERS,
  type GestaoQ01ClientFixture,
} from "./identities.js";
import { GESTAO_Q01_SENTINEL } from "./resources.js";

export type GestaoQ01AccessState =
  "absent" | "pending" | "approved" | "rejected" | "revoked" | "expired";

interface AccessRecord {
  requestId: string;
  round: number;
  state: GestaoQ01AccessState;
  clientId: string;
  agentId: string;
  contentHash: string;
  token?: string;
  previousToken?: string;
}

interface ReplicaCacheEntry {
  value: AgentAccessStatus;
  expiresAt: number;
}

export interface GestaoQ01ReplicaView {
  readonly name: "A" | "B";
  readonly gateway: PlugServerGatewayPort;
  heat(clientId: string, agentId: string): void;
  cacheHas(clientId: string, agentId: string): boolean;
}

const TOKEN_TTL_MS = 15_000;

const cloneClients = (): Map<string, GestaoQ01ClientFixture> =>
  new Map(Object.values(GESTAO_Q01_CLIENTS).map((client) => [client.id, { ...client }]));

export class GestaoQ01HubStore {
  readonly barriers = new GestaoQ01Barriers();
  readonly email = new GestaoQ01EmailCapture();
  readonly agent = new GestaoQ01ControllableAgent();
  readonly notifications: string[] = [];
  private readonly access = new Map<string, AccessRecord>();
  private readonly clients = cloneClients();
  private readonly replicaCaches = {
    A: new Map<string, ReplicaCacheEntry>(),
    B: new Map<string, ReplicaCacheEntry>(),
  };

  pairKey(clientId: string, agentId: string): string {
    return `${clientId}:${agentId}`;
  }

  record(clientId: string, agentId: string): AccessRecord | undefined {
    return this.access.get(this.pairKey(clientId, agentId));
  }

  async requestAccess(
    client: GestaoQ01ClientFixture,
    agentId: string,
    content = "request",
  ): Promise<RequestAgentAccessResult> {
    await this.barriers.hold("beforeSend");
    if (client.status !== "active") {
      throw Object.assign(new Error("Client inactive"), { code: "FORBIDDEN", status: 403 });
    }
    const agent = this.requireAgent(agentId);
    if (agent.kind === "foreign") {
      throw Object.assign(new Error("Agent not visible"), { code: "FORBIDDEN", status: 403 });
    }
    const key = this.pairKey(client.id, agentId);
    const existing = this.access.get(key);
    if (existing?.state === "approved") {
      return {
        requested: [],
        alreadyApproved: [agentId],
        newRequests: [],
      };
    }
    const contentHash = hashContent(content);
    if (existing?.state === "pending") {
      if (existing.contentHash !== contentHash) {
        throw Object.assign(new Error("Idempotency conflict"), { code: "CONFLICT", status: 409 });
      }
      return {
        requested: [],
        alreadyApproved: [],
        newRequests: [],
      };
    }
    const token = randomUUID().replaceAll("-", "");
    const round = existing ? existing.round + 1 : 1;
    this.access.set(key, {
      requestId: existing?.requestId ?? randomUUID(),
      round,
      state: "pending",
      clientId: client.id,
      agentId,
      contentHash,
      token,
      previousToken: existing?.token,
    });
    this.email.capture({
      kind: "client-access-request",
      to: GESTAO_Q01_USERS.agentOwner.email,
      subject: "Pedido de acesso",
      token,
      agentId,
      clientEmail: client.email,
      body: `Pedido da ${client.name} para ${agentId}`,
    });
    this.notifications.push(`request:${key}:${round}`);
    return {
      requested: [agentId],
      alreadyApproved: [],
      newRequests: [agentId],
    };
  }

  async decide(
    actorUserId: string,
    clientId: string,
    agentId: string,
    decision: "approved" | "rejected",
    token?: string,
  ): Promise<AccessRecord> {
    await this.barriers.hold("atDecision");
    const record = this.access.get(this.pairKey(clientId, agentId));
    if (record?.state !== "pending") {
      throw Object.assign(new Error("No pending round"), { code: "CONFLICT", status: 409 });
    }
    const agent = this.requireAgent(agentId);
    if (actorUserId !== agent.ownerUserId) {
      throw Object.assign(new Error("Not owner"), { code: "FORBIDDEN", status: 403 });
    }
    if (token && record.token !== token) {
      throw Object.assign(new Error("Stale round"), { code: "GONE", status: 410 });
    }
    record.state = decision;
    record.previousToken = record.token;
    record.token = undefined;
    this.invalidateReplicaCaches(clientId, agentId);
    this.email.capture({
      kind: decision === "approved" ? "client-access-approved" : "client-access-rejected",
      to: this.requireClient(clientId).email,
      subject: decision === "approved" ? "Acesso aprovado" : "Acesso recusado",
      agentId,
      clientEmail: this.requireClient(clientId).email,
      body: decision,
    });
    this.notifications.push(`decision:${this.pairKey(clientId, agentId)}:${record.round}`);
    return record;
  }

  expireSelected(clientId: string, agentId: string): AccessRecord {
    const record = this.access.get(this.pairKey(clientId, agentId));
    if (record?.state !== "pending") {
      throw new Error("Nada a expirar.");
    }
    record.state = "expired";
    record.previousToken = record.token;
    record.token = undefined;
    return record;
  }

  async sweepExpired(): Promise<number> {
    const selected = [...this.access.values()].filter((row) => row.state === "pending");
    await this.barriers.hold("afterExpiredSelection");
    let expired = 0;
    for (const row of selected) {
      if (row.state !== "pending") {
        continue;
      }
      row.state = "expired";
      row.previousToken = row.token;
      row.token = undefined;
      expired += 1;
    }
    return expired;
  }

  revoke(clientId: string, agentId: string): void {
    const key = this.pairKey(clientId, agentId);
    const existing = this.access.get(key);
    this.access.set(key, {
      requestId: existing?.requestId ?? randomUUID(),
      round: existing?.round ?? 1,
      state: "revoked",
      clientId,
      agentId,
      contentHash: existing?.contentHash ?? hashContent("revoked"),
    });
    this.invalidateReplicaCaches(clientId, agentId);
  }

  blockClient(clientId: string): void {
    const client = this.requireClient(clientId);
    this.clients.set(clientId, { ...client, status: "blocked" });
    this.replicaCaches.A.clear();
    this.replicaCaches.B.clear();
  }

  statusFor(
    replica: "A" | "B",
    client: GestaoQ01ClientFixture,
    agentId: string,
    now = Date.now(),
  ): AgentAccessStatus {
    const cacheKey = this.pairKey(client.id, agentId);
    const cached = this.replicaCaches[replica].get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    const record = this.record(client.id, agentId);
    const observation = this.agent.observe(agentId);
    const state: AgentAccessStatus["state"] = record
      ? record.state === "absent"
        ? "unknown"
        : record.state
      : "unknown";
    return {
      agentId,
      state,
      hasClientToken: state === "approved",
      isHubConnected: observation.online,
    };
  }

  heatReplica(replica: "A" | "B", client: GestaoQ01ClientFixture, agentId: string): void {
    const value = this.statusFor(replica, client, agentId, 0);
    this.replicaCaches[replica].set(this.pairKey(client.id, agentId), {
      value,
      expiresAt: Date.now() + TOKEN_TTL_MS,
    });
  }

  replicaHasCache(replica: "A" | "B", clientId: string, agentId: string): boolean {
    const entry = this.replicaCaches[replica].get(this.pairKey(clientId, agentId));
    return Boolean(entry && entry.expiresAt > Date.now());
  }

  replicaView(name: "A" | "B"): GestaoQ01ReplicaView {
    return {
      name,
      gateway: this.gateway(name),
      heat: (clientId, agentId) => {
        this.heatReplica(name, this.requireClient(clientId), agentId);
      },
      cacheHas: (clientId, agentId) => this.replicaHasCache(name, clientId, agentId),
    };
  }

  gateway(replica: "A" | "B" = "A"): PlugServerGatewayPort {
    return {
      login: async (email, password) => this.login(email, password),
      getClientProfile: async (token) => {
        const client = this.clientFromToken(token);
        return { clientId: client.id, active: client.status === "active" };
      },
      refresh: async () => {
        throw new Error("Refresh Q01 exige sessão explícita.");
      },
      requestAgentAccess: async (accessToken, agentId) => {
        const client = this.clientFromToken(accessToken);
        return this.requestAccess(client, agentId);
      },
      getAgentAccessStatus: async (accessToken, agentId) => {
        const client = this.clientFromToken(accessToken);
        return this.statusFor(replica, client, agentId);
      },
      putClientToken: async () => {
        throw new Error("Token técnico do hub não preenche fonte Q01.");
      },
      getClientTokenPolicy: async ({ clientToken }) => this.policy(clientToken),
      executeSql: async (input) => this.executeSql(input.clientToken ?? "", input.sql),
      describeSource: async ({ database, clientToken }) => ({
        contractVersion: 1,
        database,
        dialect: "postgres",
        identityHash: createHash("sha256").update(`${database}:${clientToken}`).digest("hex"),
        identityKind: "native",
        engineVersion: "postgres-q01",
        verifiedAt: new Date().toISOString(),
      }),
    };
  }

  async deliver(
    replica: "A" | "B",
    client: GestaoQ01ClientFixture,
    agentId: string,
  ): Promise<AgentAccessStatus> {
    await this.barriers.hold("beforeDelivery");
    return this.statusFor(replica, client, agentId);
  }

  notificationCount(prefix: string): number {
    return this.notifications.filter((item) => item.startsWith(prefix)).length;
  }

  private login(email: string, password: string): PlugHubTokens {
    const client = [...this.clients.values()].find((item) => item.email === email);
    const user = Object.values(GESTAO_Q01_USERS).find((item) => item.email === email);
    if ((!client && !user) || password !== GESTAO_Q01_USERS.agentOwner.password) {
      throw new Error("Credencial Q01 inválida.");
    }
    if (client && client.status !== "active") {
      throw Object.assign(new Error("Client inactive"), { code: "FORBIDDEN", status: 403 });
    }
    const subject = client?.id ?? user?.id ?? email;
    return { accessToken: `q01-${subject}`, refreshToken: `q01-refresh-${subject}` };
  }

  private clientFromToken(accessToken: string): GestaoQ01ClientFixture {
    const id = accessToken.replace(/^q01-/, "");
    return this.requireClient(id);
  }

  private requireClient(id: string): GestaoQ01ClientFixture {
    const client = this.clients.get(id);
    if (!client) {
      throw new Error(`Client Q01 desconhecido: ${id}`);
    }
    return client;
  }

  private requireAgent(
    agentId: string,
  ): (typeof GESTAO_Q01_AGENTS)[keyof typeof GESTAO_Q01_AGENTS] {
    const agent = Object.values(GESTAO_Q01_AGENTS).find((item) => item.id === agentId);
    if (!agent) {
      throw new Error(`Agente Q01 desconhecido: ${agentId}`);
    }
    return agent;
  }

  private policy(clientToken: string): ClientTokenPolicy {
    const agent = GESTAO_Q01_AGENTS.vendasOwned.technicalTokens.some((t) => t === clientToken)
      ? GESTAO_Q01_AGENTS.vendasOwned
      : undefined;
    const database =
      agent?.databases[agent.technicalTokens.findIndex((t) => t === clientToken)] ?? null;
    return {
      allTables: true,
      tables: [],
      fullPolicy: {
        allViews: false,
        allPermissions: false,
        revoked: false,
        database,
        globalPermissions: { read: true, update: false, delete: false, ddl: false },
        rules: [],
      },
    };
  }

  private async executeSql(clientToken: string, _sql: string): Promise<SqlExecuteResult> {
    if (clientToken.includes(GESTAO_Q01_SENTINEL)) {
      throw new Error("Sentinela Q01 não pode aparecer no SQL.");
    }
    return { columns: ["ok"], rows: [{ ok: 1 }] };
  }

  private invalidateReplicaCaches(clientId: string, agentId: string): void {
    const key = this.pairKey(clientId, agentId);
    this.replicaCaches.A.delete(key);
    this.replicaCaches.B.delete(key);
  }
}

const hashContent = (content: string): string => createHash("sha256").update(content).digest("hex");
