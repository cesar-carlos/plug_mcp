import { randomBytes, randomUUID } from "node:crypto";
import type { GestaoF07AuthorizedRpc } from "../../../src/domain/persona-v2/gestao/acoes.js";
import type {
  GestaoAcaoCatalogoItem,
  GestaoAcoesHubPort,
  GestaoAcoesKind,
  GestaoAcoesSessao,
  GestaoHubCommandResult,
} from "../../../src/domain/ports/gestao-acoes.port.js";

const opaque = (): string => randomBytes(24).toString("base64url");

interface HubActor {
  readonly consumerId: string;
  readonly clientId: string;
  readonly kind: GestaoAcoesKind;
  readonly accessToken: string;
  readonly grantedMethods: readonly GestaoF07AuthorizedRpc[];
  readonly grantedActionIds: readonly string[];
}

/**
 * In-memory hub for F07. Does not implement F02 REST, F03 catalog,
 * ClientAgentAccess, /mcp/gestao, live F04 socket or ENABLE_ACTION_IO_HOMOLOGATION.
 */
export class GestaoF07PinHub implements GestaoAcoesHubPort {
  readonly actors = new Map<string, HubActor>();
  readonly restAdapterUsed = false;
  readonly catalogFromF03 = false;
  actionIoHomologation = false;
  commandMode: "ok" | "agent_offline" | "hub_down" | "http_202" | "unknown_agent" = "ok";
  publishedActions: GestaoAcaoCatalogoItem[] = [
    { actionId: "published-restart", published: true, ioEligible: false },
    { actionId: "published-io-shell", published: true, ioEligible: true },
  ];
  discoverMethods: readonly string[] = [
    "rpc.discover",
    "agent.getHealth",
    "agent.getProfile",
    "agent.action.run",
    "agent.action.validateRun",
    "agent.action.cancel",
    "agent.action.getExecution",
    "agent.action.sendInput",
    "agent.action.closeInput",
    "agent.action.getInputStatus",
    "agent.action.readIo",
    "agent.action.listAvailable",
    "agent.action.findExecution",
    "sql.execute",
  ];
  catalogVersion = 1;
  ioVersion = 1;
  events: unknown[] = [];
  outputComplete = false;
  readonly executions = new Map<string, string>();
  readonly messages = new Map<string, Record<string, unknown>>();
  discoverVersion = "2.11.2";
  readonly sentMethods: string[] = [];

  seedClient(clientId: string = randomUUID()): HubActor {
    return this.seedActor("client", clientId);
  }

  seedActor(kind: GestaoAcoesKind = "client", clientId: string = randomUUID()): HubActor {
    const allActions = this.publishedActions.map((item) => item.actionId);
    const actor: HubActor = {
      consumerId: randomUUID(),
      clientId,
      kind,
      accessToken: opaque(),
      grantedMethods: [
        "agent.action.run",
        "agent.action.validateRun",
        "agent.action.cancel",
        "agent.action.getExecution",
        "agent.action.sendInput",
        "agent.action.closeInput",
        "agent.action.getInputStatus",
        "agent.action.readIo",
        "agent.action.listAvailable",
        "agent.action.findExecution",
      ],
      grantedActionIds:
        kind === "source" ? [] : allActions.filter((id) => id !== "published-io-shell"),
    };
    this.actors.set(actor.accessToken, actor);
    return actor;
  }

  secondConsumer(clientId: string): HubActor {
    return this.seedActor("client", clientId);
  }

  async resolveSession(accessToken: string): Promise<GestaoAcoesSessao | null> {
    const actor = this.actors.get(accessToken);
    return actor
      ? {
          consumerId: actor.consumerId,
          clientId: actor.clientId,
          kind: actor.kind,
          grantedMethods: actor.grantedMethods,
          grantedActionIds: actor.grantedActionIds,
        }
      : null;
  }

  async listPublishedActions(_agentId: string): Promise<readonly GestaoAcaoCatalogoItem[]> {
    void _agentId;
    return this.publishedActions;
  }

  async sendCommand(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly command: unknown;
  }): Promise<GestaoHubCommandResult> {
    void input.accessToken;
    const list = Array.isArray(input.command) ? input.command : [input.command];
    for (const raw of list) {
      const method =
        typeof (raw as { method?: unknown }).method === "string"
          ? (raw as { method: string }).method
          : "";
      this.sentMethods.push(method);
    }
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
            agentActions: { io: { version: this.ioVersion }, catalogVersion: this.catalogVersion },
            methods: this.discoverMethods,
            agentId: input.agentId,
          },
        };
      }
      if (command.method === "agent.action.validateRun" || command.method === "agent.action.run") {
        const params = (command.params ?? {}) as Record<string, unknown>;
        const id = randomUUID();
        if (command.method === "agent.action.run")
          this.executions.set(
            JSON.stringify([input.agentId, params.action_id, params.idempotency_key]),
            id,
          );
        return {
          id: command.id,
          success: true,
          result: {
            valid: true,
            ...(params.io ? { io: { next_input_sequence: 0, stdin_state: "open" } } : {}),
            execution_id: id,
            action_id: params.action_id,
            status: command.method === "agent.action.run" ? "running" : "valid",
          },
        };
      }
      const params = (command.params ?? {}) as Record<string, unknown>;
      const ok = (result: Record<string, unknown>) => ({ id: command.id, success: true, result });
      if (command.method === "agent.action.findExecution") {
        const id = this.executions.get(
          JSON.stringify([input.agentId, params.action_id, params.idempotency_key]),
        );
        return ok({ found: !!id, execution_id: id });
      }
      if (command.method === "agent.action.listAvailable")
        return ok({
          actions: this.publishedActions.map((item) => ({
            action_id: item.actionId,
            io_eligible: item.ioEligible,
          })),
          next_cursor: null,
        });
      const key = JSON.stringify([params.execution_id, params.message_id]);
      if (
        command.method === "agent.action.sendInput" ||
        command.method === "agent.action.closeInput"
      ) {
        const close = command.method === "agent.action.closeInput";
        const receipt = {
          execution_id: params.execution_id,
          message_id: params.message_id,
          sequence: params.sequence,
          next_input_sequence: Number(params.sequence) + 1,
          state: close ? "closed" : "accepted",
          stdin_state: close ? "closed" : "open",
        };
        this.messages.set(key, receipt);
        return ok(receipt);
      }
      if (command.method === "agent.action.getInputStatus") return ok(this.messages.get(key) ?? {});
      if (command.method === "agent.action.readIo")
        return ok({
          execution_id: params.execution_id,
          events: this.events,
          next_sequence: Number(params.after_sequence) + this.events.length,
          output_complete: this.outputComplete,
          terminal: true,
        });
      if (command.method === "agent.action.cancel") {
        return {
          id: command.id,
          success: true,
          result: { cancelled: true },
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
