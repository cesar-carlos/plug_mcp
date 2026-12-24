import { randomBytes, randomUUID } from "node:crypto";
import type { GestaoF04AuthorizedRpc } from "../../../src/domain/persona-v2/gestao/diagnostico.js";
import type {
  GestaoDiagnosticoHubPort,
  GestaoDiagnosticoSessao,
  GestaoHubCommandResult,
  GestaoHubHealthKind,
  GestaoHubHealthProbe,
} from "../../../src/domain/ports/gestao-diagnostico.port.js";

const opaque = (): string => randomBytes(24).toString("base64url");

interface HubActor {
  readonly subjectId: string;
  readonly kind: "client" | "owner";
  readonly accessToken: string;
  readonly grantedMethods: readonly GestaoF04AuthorizedRpc[];
}

/**
 * In-memory hub for F04. Does not implement F02 REST, F03 catalog,
 * ClientAgentAccess, /mcp/gestao or ENABLE_ACTION_IO_HOMOLOGATION.
 */
export class GestaoF04PinHub implements GestaoDiagnosticoHubPort {
  readonly actors = new Map<string, HubActor>();
  readonly restAdapterUsed = false;
  readonly catalogConsulted = false;
  readonly clientAgentAccess: readonly unknown[] = [];
  readonly actionIoHomologation = false;
  hubDown = false;
  ready = true;
  redis: GestaoHubHealthProbe = {
    httpStatus: 200,
    payload: {
      status: "ok",
      modules: {
        adapter: { active: false, reason: "skipped" },
        socketRateLimit: { active: false, reason: "skipped" },
      },
    },
  };
  commandMode: "ok" | "agent_offline" | "hub_down" | "http_202" | "unknown_agent" = "ok";
  liveProfile: Record<string, unknown> = {
    name: "Agente Vendas",
    profileVersion: 3,
    installationVersion: 11,
    email: "dono@example.test",
    celular: "+5500000000000",
    ownerName: "Pessoa Física",
  };
  discoverMethods: readonly string[] = [
    "agent.getHealth",
    "agent.getProfile",
    "rpc.discover",
    "agent.action.run",
    "sql.execute",
  ];
  discoverVersion = "2.11.2";

  seedActor(kind: "client" | "owner" = "owner"): HubActor {
    const actor: HubActor = {
      subjectId: randomUUID(),
      kind,
      accessToken: opaque(),
      grantedMethods: ["agent.getHealth", "agent.getProfile", "rpc.discover"],
    };
    this.actors.set(actor.accessToken, actor);
    return actor;
  }

  async resolveSession(accessToken: string): Promise<GestaoDiagnosticoSessao | null> {
    const actor = this.actors.get(accessToken);
    return actor
      ? {
          subjectId: actor.subjectId,
          kind: actor.kind,
          grantedMethods: actor.grantedMethods,
        }
      : null;
  }

  async probeHealth(kind: GestaoHubHealthKind): Promise<GestaoHubHealthProbe> {
    if (this.hubDown && kind !== "live") {
      return {
        httpStatus: 503,
        payload: { status: "degraded", timestamp: "2026-12-22T00:00:00.000Z" },
      };
    }
    if (kind === "ping") {
      return {
        httpStatus: 200,
        payload: { message: "pong", timestamp: "2026-12-22T00:00:00.000Z" },
      };
    }
    if (kind === "live") {
      return {
        httpStatus: 200,
        payload: { status: "ok", mode: "live", timestamp: "2026-12-22T00:00:00.000Z" },
      };
    }
    if (kind === "redis") {
      return this.redis;
    }
    if (kind === "ready" || kind === "health") {
      return {
        httpStatus: this.ready ? 200 : 503,
        payload: {
          status: this.ready ? "ok" : "degraded",
          mode: "ready",
          timestamp: "2026-12-22T00:00:00.000Z",
          checks: { envLoaded: true, database: this.ready },
        },
      };
    }
    return { httpStatus: 200, payload: { timestamp: "2026-12-22T00:00:00.000Z" } };
  }

  async sendCommand(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly command: unknown;
  }): Promise<GestaoHubCommandResult> {
    void input.accessToken;
    if (this.commandMode === "hub_down") {
      return {
        httpStatus: 503,
        hubAvailable: false,
        agentReachable: false,
        envelope: { error: "hub_unavailable" },
      };
    }
    if (this.commandMode === "unknown_agent") {
      return {
        httpStatus: 404,
        hubAvailable: true,
        agentReachable: false,
        envelope: { code: "AGENT_UNAVAILABLE" },
      };
    }
    if (this.commandMode === "http_202") {
      return {
        httpStatus: 202,
        hubAvailable: true,
        agentReachable: false,
        envelope: { notification: true },
      };
    }
    const list = Array.isArray(input.command) ? input.command : [input.command];
    const items = list.map((raw) => {
      const command = raw as Record<string, unknown>;
      if (this.commandMode === "agent_offline") {
        return {
          id: command.id,
          success: false,
          error: { code: -32000, message: "agent_offline" },
        };
      }
      if (command.method === "rpc.discover") {
        return {
          id: command.id,
          success: true,
          result: {
            api_version: this.discoverVersion,
            methods: this.discoverMethods,
            agentId: input.agentId,
          },
        };
      }
      if (command.method === "agent.getHealth") {
        return {
          id: command.id,
          success: true,
          result: { status: "ok", source: "agent" },
        };
      }
      if (command.method === "agent.getProfile") {
        return {
          id: command.id,
          success: true,
          result: { ...this.liveProfile, agentId: input.agentId },
        };
      }
      return {
        id: command.id,
        success: false,
        error: { code: -32601, message: "method not found" },
      };
    });
    return {
      httpStatus: 200,
      hubAvailable: true,
      agentReachable: this.commandMode !== "agent_offline",
      envelope: {
        mode: "bridge",
        agentId: input.agentId,
        response:
          items.length === 1
            ? { type: "single", success: items[0]?.success === true, item: items[0] }
            : { type: "batch", success: items.every((item) => item.success), items },
      },
    };
  }
}
