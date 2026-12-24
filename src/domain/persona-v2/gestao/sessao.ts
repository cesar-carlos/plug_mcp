import type { GestaoPerfil, GestaoSessaoKind } from "./identidade.js";
import type { GestaoErro } from "./erros.js";

export type GestaoPapel = "client" | "user" | "admin" | "none";

export type GestaoSessaoEstado =
  | "ativa"
  | "expirada"
  | "revogada"
  | "papel_perdido"
  | "refresh_consumido"
  | "saida_local_revogacao_remota_incerta";

export interface GestaoContaResumo {
  readonly accountRef: string;
  readonly clientId: string;
  readonly displayName: string;
  readonly own: boolean;
  readonly status: "active" | "pending" | "blocked" | "unknown";
}

export interface GestaoSessao {
  readonly sessionId: string;
  readonly kind: GestaoSessaoKind;
  readonly perfil: GestaoPerfil;
  readonly hubOrigin: string;
  readonly subjectId: string;
  readonly papel: GestaoPapel;
  readonly estado: GestaoSessaoEstado;
  readonly expiresAt: string;
  readonly tokenVersion: number;
  readonly personaId: string | null;
  readonly additionalAccount: GestaoContaResumo | null;
}

export interface GestaoSessaoExemplo {
  readonly id: string;
  readonly description: string;
  readonly session: GestaoSessao;
  readonly error: GestaoErro | null;
}
