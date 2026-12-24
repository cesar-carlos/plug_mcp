import type { GestaoUserOauthRecord, GestaoUserToken } from "../persona-v2/gestao-persistence.js";
import type { GestaoPersonaVinculoStore } from "./gestao-persona-vinculo.port.js";
import type { GestaoUserStore } from "./gestao-user.port.js";

/**
 * Runtime de M06 sobre a porta de M01. `consumed_at` não entra no JSON cifrado:
 * o gatilho de 0059 só admite atualizar essa coluna. M01 integra listagem/hash
 * e o UPDATE de consumo no adaptador PostgreSQL.
 */
export interface GestaoCredentialStore extends GestaoUserStore {
  currentRefreshes(userId: string, now: Date): Promise<readonly GestaoUserOauthRecord[]>;
  listTokens(userId: string): Promise<readonly GestaoUserToken[]>;
  tokenByHash(tokenHash: string): Promise<GestaoUserToken | null>;
  consumeOauth(idHash: string, now: Date): Promise<GestaoUserOauthRecord | null>;
}

export interface GestaoVinculoCredentialStore extends GestaoPersonaVinculoStore {
  revokeGrant(id: string, now: Date): Promise<void>;
}

export interface GestaoCredentialRepositoryPort {
  transaction<T>(
    locks: { readonly userIds: readonly string[] },
    action: (
      store: GestaoCredentialStore & { readonly vinculos: GestaoVinculoCredentialStore },
    ) => Promise<T>,
  ): Promise<T>;
}

export interface GestaoAuthoritySnapshot {
  readonly active: boolean;
  readonly admin: boolean;
}

/** Papel vigente no hub (H01). Ausência ou perda de papel recusa o token. */
export interface GestaoAuthorityPort {
  current(userId: string, hubOrigin: string, hubUserId: string): Promise<GestaoAuthoritySnapshot>;
}

export interface GestaoConsoleSession {
  readonly userId: string;
  readonly hubOrigin: string;
  readonly hubUserId: string;
  readonly admin: boolean;
  readonly expiresAt: Date;
}

export interface GestaoConsoleSessionPort {
  read(sessionId: string): Promise<GestaoConsoleSession>;
}
