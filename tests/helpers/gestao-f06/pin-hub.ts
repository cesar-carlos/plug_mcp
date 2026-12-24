import { createHash, randomUUID } from "node:crypto";
import type { GestaoEventoAudiencia } from "../../../src/domain/persona-v2/gestao/eventos.js";
import { GestaoFailure } from "../../../src/domain/persona-v2/gestao/erros.js";
import type {
  GestaoEventosActor,
  GestaoEventosHubPort,
  GestaoEventosPublishInput,
  GestaoEventosHubPublishResult,
  GestaoEventosSessionPort,
} from "../../../src/domain/ports/gestao-eventos.port.js";

const pairKey = (clientId: string, idempotencyKey: string): string =>
  `${clientId}:${idempotencyKey}`;

const fingerprint = (input: GestaoEventosPublishInput): string =>
  createHash("sha256")
    .update(
      JSON.stringify({
        eventName: input.eventName,
        payload: input.payload,
        attachments: input.attachments.map((attachment) => ({
          originalName: attachment.originalName,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          sha256: createHash("sha256").update(attachment.bytes).digest("hex"),
        })),
      }),
      "utf8",
    )
    .digest("hex");

/**
 * In-memory hub for F06. Subscribers are local to this process.
 * Does not persist F05 PWA subscriptions, F03 catalog or /mcp/gestao.
 */
export class GestaoF06PinHub implements GestaoEventosSessionPort, GestaoEventosHubPort {
  readonly sessions = new Map<string, GestaoEventosActor>();
  readonly subscribers = new Map<string, Set<string>>();
  readonly published: GestaoEventosHubPublishResult[] = [];
  readonly idempotency = new Map<
    string,
    { readonly fingerprint: string; readonly result: GestaoEventosHubPublishResult }
  >();
  publishCalls = 0;
  readonly f05PersistedSubscriptionsUsed = false;
  readonly catalogUsed = false;
  readonly mcpGestaoUsed = false;

  actor(accessToken: string): GestaoEventosActor | null {
    return this.sessions.get(accessToken) ?? null;
  }

  seedClient(): { readonly clientId: string; readonly accessToken: string } {
    const clientId = randomUUID();
    const accessToken = `client-${clientId}`;
    this.sessions.set(accessToken, { kind: "client", id: clientId });
    return { clientId, accessToken };
  }

  seedOwner(): { readonly accessToken: string } {
    const accessToken = `owner-${randomUUID()}`;
    return { accessToken };
  }

  subscribeLocal(clientId: string, eventName: string, subscriberId: string): void {
    const key = `${clientId}:${eventName}`;
    const current = this.subscribers.get(key) ?? new Set<string>();
    current.add(subscriberId);
    this.subscribers.set(key, current);
  }

  async previewAudience(clientId: string, eventName: string): Promise<GestaoEventoAudiencia> {
    const count = this.subscribers.get(`${clientId}:${eventName}`)?.size ?? 0;
    return {
      localSubscriberCount: count,
      instanceScope: "this_instance",
      deliveryPromised: false,
    };
  }

  async publish(input: GestaoEventosPublishInput): Promise<GestaoEventosHubPublishResult> {
    if (input.idempotencyKey !== undefined) {
      const key = pairKey(input.clientId, input.idempotencyKey);
      const existing = this.idempotency.get(key);
      const nextFingerprint = fingerprint(input);
      if (existing) {
        if (existing.fingerprint !== nextFingerprint) {
          throw new GestaoFailure(
            "GESTAO_VERSION_CONFLICT",
            409,
            randomUUID(),
            "Idempotency-Key já usada com outro conteúdo.",
          );
        }
        return existing.result;
      }
      const result = this.emit(input);
      this.idempotency.set(key, { fingerprint: nextFingerprint, result });
      return result;
    }
    return this.emit(input);
  }

  private emit(input: GestaoEventosPublishInput): GestaoEventosHubPublishResult {
    this.publishCalls += 1;
    const localRecipients = this.subscribers.get(`${input.clientId}:${input.eventName}`)?.size ?? 0;
    const result: GestaoEventosHubPublishResult = {
      eventId: randomUUID(),
      eventName: input.eventName,
      localRecipients,
      instanceScope: "this_instance",
      deliveryClaimed: false,
      idempotentReplay: false,
    };
    this.published.push(result);
    return result;
  }
}
