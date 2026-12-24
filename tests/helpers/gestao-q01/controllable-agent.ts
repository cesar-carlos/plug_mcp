import { createServer, type Server } from "node:http";
import { GESTAO_Q01_HOST, GESTAO_Q01_PORTS } from "./resources.js";
import { GESTAO_Q01_AGENTS, type GestaoQ01AgentFixture } from "./identities.js";

export interface GestaoQ01AgentObservation {
  readonly agentId: string;
  readonly name: string;
  readonly online: boolean;
  readonly databases: readonly string[];
  readonly incompletePolicy: boolean;
  readonly missingCapability: boolean;
  readonly identityChanged: boolean;
}

export class GestaoQ01ControllableAgent {
  private readonly observations = new Map<string, GestaoQ01AgentObservation>();
  private server: Server | undefined;

  constructor() {
    for (const agent of Object.values(GESTAO_Q01_AGENTS)) {
      this.observations.set(agent.id, observationFrom(agent));
    }
  }

  setOnline(agentId: string, online: boolean): void {
    const current = this.require(agentId);
    this.observations.set(agentId, { ...current, online });
  }

  setIncompletePolicy(agentId: string, incompletePolicy: boolean): void {
    const current = this.require(agentId);
    this.observations.set(agentId, { ...current, incompletePolicy });
  }

  setMissingCapability(agentId: string, missingCapability: boolean): void {
    const current = this.require(agentId);
    this.observations.set(agentId, { ...current, missingCapability });
  }

  changePhysicalIdentity(agentId: string): void {
    const current = this.require(agentId);
    this.observations.set(agentId, { ...current, identityChanged: true });
  }

  observe(agentId: string): GestaoQ01AgentObservation {
    return this.require(agentId);
  }

  list(): readonly GestaoQ01AgentObservation[] {
    return [...this.observations.values()];
  }

  async listen(port = GESTAO_Q01_PORTS.agent): Promise<string> {
    if (this.server) {
      throw new Error("Agente controlável Q01 já está escutando.");
    }
    this.server = createServer((req, res) => {
      if (req.method === "GET" && req.url === "/health") {
        const online = [...this.observations.values()].filter((item) => item.online).length;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, online, total: this.observations.size }));
        return;
      }
      if (req.method === "GET" && req.url === "/agents") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ agents: this.list() }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(port, GESTAO_Q01_HOST, resolve);
    });
    return `http://${GESTAO_Q01_HOST}:${port}`;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (!server) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  private require(agentId: string): GestaoQ01AgentObservation {
    const current = this.observations.get(agentId);
    if (!current) {
      throw new Error(`Agente Q01 desconhecido: ${agentId}`);
    }
    return current;
  }
}

const observationFrom = (agent: GestaoQ01AgentFixture): GestaoQ01AgentObservation => ({
  agentId: agent.id,
  name: agent.name,
  online: agent.online,
  databases: agent.databases,
  incompletePolicy: false,
  missingCapability: false,
  identityChanged: false,
});
