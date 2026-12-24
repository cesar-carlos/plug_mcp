import type { GestaoF07AuthorizedRpc } from "../persona-v2/gestao/acoes.js";

export type GestaoAcoesKind = "client" | "owner" | "source";

export interface GestaoAcoesSessao {
  readonly consumerId: string;
  readonly clientId: string;
  readonly kind: GestaoAcoesKind;
  readonly grantedMethods: readonly GestaoF07AuthorizedRpc[];
  readonly grantedActionIds: readonly string[];
}

export interface GestaoAcaoCatalogoItem {
  readonly actionId: string;
  readonly published: true;
  readonly ioEligible: boolean;
}

export interface GestaoHubCommandResult {
  readonly httpStatus: 200 | 202 | 404 | 503;
  readonly hubAvailable: boolean;
  readonly agentReachable: boolean;
  readonly envelope: unknown;
}

export interface GestaoAcoesHubPort {
  readonly actionIoHomologation: boolean;
  readonly restAdapterUsed: boolean;
  readonly catalogFromF03: boolean;
  resolveSession(accessToken: string): Promise<GestaoAcoesSessao | null>;
  listPublishedActions(agentId: string): Promise<readonly GestaoAcaoCatalogoItem[]>;
  sendCommand(input: {
    readonly accessToken: string;
    readonly agentId: string;
    readonly command: unknown;
  }): Promise<GestaoHubCommandResult>;
}
