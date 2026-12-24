/** Gestão User is isolated from persona identity. Names never prove equivalence. */

export type GestaoPerfil = "cliente" | "gestao" | "admin_global";

export type GestaoSessaoKind = "cliente_responsavel" | "cliente_adicional" | "gestao_user";

export type HubOrigin = string & { readonly __brand: "HubOrigin" };

export type ClientId = string & { readonly __brand: "ClientId" };

export type UserId = string & { readonly __brand: "UserId" };

export type AgentId = string & { readonly __brand: "AgentId" };

export type PersonaId = string & { readonly __brand: "PersonaId" };

export type SupportId = string & { readonly __brand: "SupportId" };

export type AttemptId = string & { readonly __brand: "AttemptId" };

export type AccountRef = string & { readonly __brand: "AccountRef" };

export interface GestaoIdentidadeClient {
  readonly kind: "client";
  readonly hubOrigin: HubOrigin;
  readonly clientId: ClientId;
}

export interface GestaoIdentidadeUser {
  readonly kind: "user";
  readonly hubOrigin: HubOrigin;
  readonly userId: UserId;
  readonly admin: boolean;
}

export type GestaoIdentidade = GestaoIdentidadeClient | GestaoIdentidadeUser;

export const GESTAO_PERFIS = ["cliente", "gestao", "admin_global"] as const;
