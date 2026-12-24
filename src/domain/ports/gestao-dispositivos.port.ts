import type { GestaoPwaOfflineGrant, GestaoPwaPushKey } from "../persona-v2/gestao/dispositivos.js";

export interface GestaoDispositivosActor {
  readonly kind: "client";
  readonly id: string;
}

export interface GestaoDispositivosSessionPort {
  actor(accessToken: string): GestaoDispositivosActor | null;
}

export interface GestaoPwaSubscriptionInput {
  readonly clientId: string;
  readonly installationId: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export interface GestaoPwaHubPort {
  issueOfflineAuthorization(
    clientId: string,
    agentIds: readonly string[],
  ): Promise<GestaoPwaOfflineGrant>;
  publicPushKey(): GestaoPwaPushKey;
  subscribe(input: GestaoPwaSubscriptionInput): Promise<void>;
  unsubscribe(clientId: string, installationId: string): Promise<void>;
}

export interface GestaoF05Clock {
  now(): Date;
}
