import type {
  GestaoAgentSessao,
  GestaoAgenteOriginal,
  GestaoLimpezaProvisoria,
  GestaoLoginInstalacao,
  GestaoOwnerSessao,
  GestaoPerfilInstalacao,
  GestaoRegistroInstalacao,
  GestaoRotacaoResultado,
} from "../persona-v2/gestao/instalacao.js";

export type GestaoHubRecoverRefusal =
  "forbidden" | "reserva_ativa" | "instalacao_alterada" | "inactive";

export type GestaoHubProfileRefusal =
  "forbidden" | "revisao_perfil_antiga" | "identidade_nao_agent";

export interface GestaoRecoverInput {
  readonly agentId: string;
  readonly ownerUserId: string;
  readonly password: string;
  readonly installationId: string;
  readonly installationSecret: string;
  readonly expectedInstallationVersion: number;
  readonly provisional?: { readonly agentId: string; readonly secret: string };
}

export interface GestaoAgentLoginInput {
  readonly email: string;
  readonly password: string;
  readonly agentId: string;
  readonly installationId?: string;
  readonly installationSecret?: string;
}

export interface GestaoProfilePatchInput {
  readonly agentId: string;
  readonly expectedProfileVersion: number;
  readonly name: string;
}

export interface GestaoInstalacaoHubPort {
  resolveOwnerSession(accessToken: string): Promise<GestaoOwnerSessao | null>;
  resolveAgentSession(accessToken: string): Promise<GestaoAgentSessao | null>;
  reauthenticateOwner(userId: string, password: string): Promise<boolean>;
  readOwnedAgent(userId: string, agentId: string): Promise<GestaoAgenteOriginal | "forbidden">;
  recoverInstallation(
    input: GestaoRecoverInput,
  ): Promise<GestaoRotacaoResultado | GestaoHubRecoverRefusal>;
  loginInstallation(input: GestaoAgentLoginInput): Promise<GestaoLoginInstalacao | "forbidden">;
  readRegistration(agentId: string): Promise<GestaoRegistroInstalacao>;
  patchProfile(
    accessToken: string,
    input: GestaoProfilePatchInput,
  ): Promise<GestaoPerfilInstalacao | GestaoHubProfileRefusal>;
  lastProvisionalCleanup(agentId: string): Promise<GestaoLimpezaProvisoria>;
}
