import { randomUUID } from "node:crypto";
import { GestaoFailure } from "../../../src/domain/persona-v2/gestao/erros.js";
import {
  GESTAO_F05_VALIDITY_MS,
  type GestaoPwaOfflineGrant,
  type GestaoPwaPushKey,
} from "../../../src/domain/persona-v2/gestao/dispositivos.js";
import type {
  GestaoDispositivosActor,
  GestaoDispositivosSessionPort,
  GestaoF05Clock,
  GestaoPwaHubPort,
  GestaoPwaSubscriptionInput,
} from "../../../src/domain/ports/gestao-dispositivos.port.js";

const pairKey = (clientId: string, installationId: string): string =>
  `${clientId}:${installationId}`;

export interface GestaoF05Pending {
  readonly eventId: string;
  readonly type: "access-approved" | "access-revoked";
  done: boolean;
}

/**
 * In-memory hub pin for H067–H070. Push deliveries are simulated; they are
 * not a real provider. F03 catalog, F04 commands and F06 REST events are
 * absent. Grants are never accepted as sessions.
 */
export class GestaoF05PinHub implements GestaoDispositivosSessionPort, GestaoPwaHubPort {
  readonly sessions = new Map<string, GestaoDispositivosActor>();
  readonly approved = new Map<string, { readonly clientId: string; readonly agentId: string }>();
  readonly agentStatus = new Map<string, "active" | "inactive">();
  readonly subscriptions = new Map<string, GestaoPwaSubscriptionInput>();
  readonly pending = new Map<string, GestaoF05Pending[]>();
  pushEnabled = true;
  publicKeyValue = "pwa-public-key-only";
  readonly privateKeyValue = "must-never-leave-the-pin";

  constructor(private readonly clock: GestaoF05Clock) {}

  actor(accessToken: string): GestaoDispositivosActor | null {
    return this.sessions.get(accessToken) ?? null;
  }

  seedClient(): { readonly clientId: string; readonly accessToken: string } {
    const clientId = randomUUID();
    const accessToken = `client-${clientId}`;
    this.sessions.set(accessToken, { kind: "client", id: clientId });
    return { clientId, accessToken };
  }

  seedAgent(status: "active" | "inactive" = "active"): string {
    const agentId = randomUUID();
    this.agentStatus.set(agentId, status);
    return agentId;
  }

  grantAccess(clientId: string, agentId: string): void {
    this.approved.set(`${clientId}:${agentId}`, { clientId, agentId });
  }

  async issueOfflineAuthorization(
    clientId: string,
    agentIds: readonly string[],
  ): Promise<GestaoPwaOfflineGrant> {
    for (const agentId of agentIds) {
      if (!this.approved.has(`${clientId}:${agentId}`)) {
        throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Agent access denied");
      }
      if (this.agentStatus.get(agentId) !== "active") {
        throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Agent access unavailable");
      }
    }
    const issuedAt = this.clock.now();
    return {
      version: 1,
      userId: clientId,
      agentIds: [...agentIds].sort(),
      issuedAt: issuedAt.toISOString(),
      expiresAt: new Date(issuedAt.getTime() + GESTAO_F05_VALIDITY_MS).toISOString(),
    };
  }

  publicPushKey(): GestaoPwaPushKey {
    return {
      enabled: this.pushEnabled,
      publicKey: this.pushEnabled ? this.publicKeyValue : null,
    };
  }

  async subscribe(input: GestaoPwaSubscriptionInput): Promise<void> {
    if (!this.pushEnabled) {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        randomUUID(),
        "Web Push is not configured",
      );
    }
    for (const existing of this.subscriptions.values()) {
      if (
        existing.installationId === input.installationId &&
        existing.clientId !== input.clientId
      ) {
        throw new GestaoFailure(
          "GESTAO_VERSION_CONFLICT",
          409,
          randomUUID(),
          "Installation belongs to a different registration",
        );
      }
      if (
        existing.endpoint === input.endpoint &&
        existing.installationId !== input.installationId
      ) {
        throw new GestaoFailure(
          "GESTAO_VERSION_CONFLICT",
          409,
          randomUUID(),
          "Endpoint belongs to a different registration",
        );
      }
    }
    this.subscriptions.set(pairKey(input.clientId, input.installationId), input);
  }

  async unsubscribe(clientId: string, installationId: string): Promise<void> {
    this.subscriptions.delete(pairKey(clientId, installationId));
    const pending = this.pending.get(pairKey(clientId, installationId)) ?? [];
    for (const job of pending) {
      job.done = true;
    }
  }

  peekSubscription(clientId: string, installationId: string): GestaoPwaSubscriptionInput | null {
    return this.subscriptions.get(pairKey(clientId, installationId)) ?? null;
  }

  peekPending(clientId: string, installationId: string): readonly GestaoF05Pending[] {
    return this.pending.get(pairKey(clientId, installationId)) ?? [];
  }

  enqueueSimulated(
    clientId: string,
    message: { readonly eventId: string; readonly type: "access-approved" | "access-revoked" },
  ): void {
    for (const [key, subscription] of this.subscriptions) {
      if (subscription.clientId !== clientId) {
        continue;
      }
      const list = this.pending.get(key) ?? [];
      list.push({ ...message, done: false });
      this.pending.set(key, list);
    }
  }
}
