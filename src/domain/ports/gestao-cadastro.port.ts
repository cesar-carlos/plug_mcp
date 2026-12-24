import type { GestaoCadastroPollStatus } from "../persona-v2/gestao/cadastro.js";

export interface GestaoCadastroHubJson {
  readonly status: number;
  readonly body: unknown;
}

export interface GestaoCadastroHubPort {
  registerClient(input: {
    readonly ownerEmail: string;
    readonly email: string;
    readonly password: string;
    readonly name: string;
    readonly lastName: string;
    readonly mobile?: string;
  }): Promise<GestaoCadastroHubJson>;
  clientRegistrationStatus(token: string): Promise<GestaoCadastroHubJson>;
  retryClientRegistration(input: {
    readonly ownerEmail: string;
    readonly email: string;
    readonly password: string;
  }): Promise<GestaoCadastroHubJson>;
  clientRegistrationReview(token: string): Promise<GestaoCadastroHubJson>;
  approveClientRegistration(token: string): Promise<GestaoCadastroHubJson>;
  rejectClientRegistration(token: string, reason?: string): Promise<GestaoCadastroHubJson>;
  registerUser(input: {
    readonly email: string;
    readonly password: string;
    readonly celular?: string;
  }): Promise<GestaoCadastroHubJson>;
  userRegistrationStatus(token: string): Promise<GestaoCadastroHubJson>;
  retryUserRegistration(input: {
    readonly email: string;
    readonly password: string;
  }): Promise<GestaoCadastroHubJson>;
  userRegistrationReview(token: string): Promise<GestaoCadastroHubJson>;
  approveUserRegistration(token: string): Promise<GestaoCadastroHubJson>;
  rejectUserRegistration(token: string, reason?: string): Promise<GestaoCadastroHubJson>;
  requestClientPasswordRecovery(email: string): Promise<GestaoCadastroHubJson>;
  clientPasswordRecoveryStatus(token: string): Promise<GestaoCadastroHubJson>;
  clientPasswordRecoveryReview(token: string): Promise<GestaoCadastroHubJson>;
  resetClientPassword(token: string, newPassword: string): Promise<GestaoCadastroHubJson>;
  patchClientMe(accessToken: string, body: Record<string, unknown>): Promise<GestaoCadastroHubJson>;
  changeClientPassword(
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GestaoCadastroHubJson>;
  uploadClientThumbnail(
    accessToken: string,
    bytes: Buffer,
    filename: string,
  ): Promise<GestaoCadastroHubJson>;
  patchUserMe(accessToken: string, body: Record<string, unknown>): Promise<GestaoCadastroHubJson>;
  changeUserPassword(
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GestaoCadastroHubJson>;
  listOwnedClients(accessToken: string): Promise<GestaoCadastroHubJson>;
  getOwnedClient(accessToken: string, clientId: string): Promise<GestaoCadastroHubJson>;
  approveOwnedClientRegistration(
    accessToken: string,
    clientId: string,
  ): Promise<GestaoCadastroHubJson>;
  rejectOwnedClientRegistration(
    accessToken: string,
    clientId: string,
    reason?: string,
  ): Promise<GestaoCadastroHubJson>;
  setOwnedClientStatus(
    accessToken: string,
    clientId: string,
    status: "active" | "blocked",
  ): Promise<GestaoCadastroHubJson>;
  listClientAgents(accessToken: string): Promise<GestaoCadastroHubJson>;
}

export interface GestaoCadastroEmailCapture {
  capture(message: {
    readonly kind: "client-registration" | "user-registration" | "password-recovery";
    readonly to: string;
    readonly token?: string;
    readonly body: string;
  }): void;
}

export type { GestaoCadastroPollStatus };
