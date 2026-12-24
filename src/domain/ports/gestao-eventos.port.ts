import type {
  GestaoEventoAnexo,
  GestaoEventoAudiencia,
  GestaoEventoEmissao,
} from "../persona-v2/gestao/eventos.js";

export interface GestaoEventosActor {
  readonly kind: "client";
  readonly id: string;
}

export interface GestaoEventosSessionPort {
  actor(accessToken: string): GestaoEventosActor | null;
}

export interface GestaoEventosPublishInput {
  readonly clientId: string;
  readonly eventName: string;
  readonly payload: unknown;
  readonly attachments: readonly GestaoEventoAnexo[];
  readonly idempotencyKey?: string;
}

export interface GestaoEventosHubPublishResult {
  readonly eventId: string;
  readonly eventName: string;
  readonly localRecipients: number;
  readonly instanceScope: "this_instance";
  readonly deliveryClaimed: false;
  readonly idempotentReplay: boolean;
}

export interface GestaoEventosHubPort {
  /**
   * Local subscriber count on this process. Not F05 persisted PWA subscriptions.
   */
  previewAudience(clientId: string, eventName: string): Promise<GestaoEventoAudiencia>;
  /**
   * Local emission only. Never claims per-subscriber delivery.
   */
  publish(input: GestaoEventosPublishInput): Promise<GestaoEventosHubPublishResult>;
}

export type { GestaoEventoEmissao };
