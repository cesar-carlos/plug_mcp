import type { GestaoF04AuthorizedRpc } from "../persona-v2/gestao/diagnostico.js";

export interface GestaoDiagnosticoSessao {
  readonly subjectId: string;
  readonly kind: "client" | "owner";
  readonly grantedMethods: readonly GestaoF04AuthorizedRpc[];
}

export type GestaoHubHealthKind = "ping" | "live" | "redis" | "ready" | "health";

export interface GestaoHubHealthProbe {
  readonly httpStatus: 200 | 503;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface GestaoHubCommandResult {
  readonly httpStatus: 200 | 202 | 404 | 503;
  readonly hubAvailable: boolean;
  readonly agentReachable: boolean;
  readonly envelope: unknown;
}

export interface GestaoDiagnosticoHubPort {
  resolveSession(accessToken: string): Promise<GestaoDiagnosticoSessao | null>;
  probeHealth(kind: GestaoHubHealthKind): Promise<GestaoHubHealthProbe>;
  sendCommand(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly command: unknown;
  }): Promise<GestaoHubCommandResult>;
}
