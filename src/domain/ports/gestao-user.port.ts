import type {
  GestaoUserAudit,
  GestaoUserIdentity,
  GestaoUserOauthRecord,
  GestaoUserToken,
} from "../persona-v2/gestao-persistence.js";
import type { GestaoPersonaVinculoStore } from "./gestao-persona-vinculo.port.js";

/** Porta de M06: identidade User, token, OAuth e auditoria sem persona. */
export interface GestaoUserStore {
  saveUser(value: GestaoUserIdentity): Promise<GestaoUserIdentity>;
  user(id: string): Promise<GestaoUserIdentity | null>;
  userByHub(hubOrigin: string, hubUserId: string): Promise<GestaoUserIdentity | null>;
  issueToken(value: {
    id: string;
    userId: string;
    name: string;
    tokenHash: string;
    expiresAt: Date | null;
  }): Promise<GestaoUserToken>;
  token(id: string): Promise<GestaoUserToken | null>;
  changeToken(
    token: Pick<GestaoUserToken, "id" | "userId" | "name" | "expiresAt">,
    expectedVersion: number,
    tokenHash?: string,
  ): Promise<GestaoUserToken>;
  revokeToken(userId: string, tokenId: string, now: Date): Promise<void>;
  saveOauth(value: {
    idHash: string;
    userId: string | null;
    grantId: string | null;
    tipo: GestaoUserOauthRecord["tipo"];
    expiresAt: Date;
    conteudo: string;
  }): Promise<void>;
  oauth(idHash: string): Promise<GestaoUserOauthRecord | null>;
  recordAudit(value: {
    userId: string;
    evento: string;
    origem: string;
    sucesso: boolean;
  }): Promise<GestaoUserAudit>;
  listAudit(userId: string): Promise<readonly GestaoUserAudit[]>;
}

export interface GestaoUserRepositoryPort {
  transaction<T>(
    locks: { readonly userIds: readonly string[] },
    action: (
      store: GestaoUserStore & { readonly vinculos: GestaoPersonaVinculoStore },
    ) => Promise<T>,
  ): Promise<T>;
}
