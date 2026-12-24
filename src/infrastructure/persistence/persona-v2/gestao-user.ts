import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { CryptoPort } from "../../../domain/ports/crypto.port.js";
import type {
  GestaoCredentialRepositoryPort,
  GestaoCredentialStore,
  GestaoVinculoCredentialStore,
} from "../../../domain/ports/gestao-credential.port.js";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import type {
  GestaoUserAudit,
  GestaoUserIdentity,
  GestaoUserOauthRecord,
  GestaoUserToken,
} from "../../../domain/persona-v2/gestao-persistence.js";
import { PostgresGestaoVinculoStore } from "./gestao-vinculos.js";

interface UserRow {
  id: string;
  hub_origin: string;
  hub_user_id: string;
}
interface TokenRow {
  id: string;
  user_id: string;
  nome: string;
  token_hash: string;
  authorization_version: number;
  expires_at: Date | null;
  revoked_at: Date | null;
}
interface OauthRow {
  id_hash: string;
  user_id: string | null;
  grant_id: string | null;
  tipo: GestaoUserOauthRecord["tipo"];
  expires_at: Date;
  consumed_at: Date | null;
  conteudo_enc: string;
}
interface AuditRow {
  id: string;
  user_id: string;
  evento: string;
  origem: string;
  sucesso: boolean;
  created_at: Date;
}

const requireCrypto = (crypto: CryptoPort | undefined): CryptoPort => {
  if (!crypto) throw new Error("Security keyring required");
  return crypto;
};

const userFrom = (row: UserRow): GestaoUserIdentity => ({
  id: row.id,
  hubOrigin: row.hub_origin,
  hubUserId: row.hub_user_id,
});

const tokenFrom = (row: TokenRow): GestaoUserToken => ({
  id: row.id,
  userId: row.user_id,
  name: row.nome,
  tokenHash: row.token_hash,
  authorizationVersion: row.authorization_version,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
});

const oauthFrom = (row: OauthRow, crypto: CryptoPort): GestaoUserOauthRecord => ({
  idHash: row.id_hash,
  userId: row.user_id,
  grantId: row.grant_id,
  tipo: row.tipo,
  expiresAt: row.expires_at,
  consumedAt: row.consumed_at,
  conteudo: crypto.decrypt(row.conteudo_enc),
});

const auditFrom = (row: AuditRow): GestaoUserAudit => ({
  id: row.id,
  userId: row.user_id,
  evento: row.evento,
  origem: row.origem,
  sucesso: row.sucesso,
  createdAt: row.created_at,
});

export class PostgresGestaoUserStore implements GestaoCredentialStore {
  constructor(
    private readonly db: pg.PoolClient,
    private readonly crypto?: CryptoPort,
  ) {}

  async saveUser(value: GestaoUserIdentity): Promise<GestaoUserIdentity> {
    const r = await this.db.query<UserRow>(
      `INSERT INTO gestao_user_identity_v2(id,hub_origin,hub_user_id) VALUES($1,$2,$3)
       ON CONFLICT(hub_origin,hub_user_id) DO NOTHING RETURNING id,hub_origin,hub_user_id`,
      [value.id, value.hubOrigin, value.hubUserId],
    );
    if (r.rows[0]) return userFrom(r.rows[0]);
    const existing = await this.userByHub(value.hubOrigin, value.hubUserId);
    if (!existing)
      throw new PersonaV2Error("OPERATION_CONFLICT", "Identidade de gestão indisponível.");
    return existing;
  }

  async user(id: string): Promise<GestaoUserIdentity | null> {
    const r = await this.db.query<UserRow>(
      "SELECT id,hub_origin,hub_user_id FROM gestao_user_identity_v2 WHERE id=$1",
      [id],
    );
    const row = r.rows[0];
    return row ? userFrom(row) : null;
  }

  async userByHub(hubOrigin: string, hubUserId: string): Promise<GestaoUserIdentity | null> {
    const r = await this.db.query<UserRow>(
      "SELECT id,hub_origin,hub_user_id FROM gestao_user_identity_v2 WHERE hub_origin=$1 AND hub_user_id=$2",
      [hubOrigin, hubUserId],
    );
    const row = r.rows[0];
    return row ? userFrom(row) : null;
  }

  async issueToken(value: {
    id: string;
    userId: string;
    name: string;
    tokenHash: string;
    expiresAt: Date | null;
  }): Promise<GestaoUserToken> {
    const r = await this.db.query<TokenRow>(
      `INSERT INTO gestao_user_token_v2(id,user_id,nome,token_hash,expires_at)
       VALUES($1,$2,$3,$4,$5) RETURNING *`,
      [value.id, value.userId, value.name, value.tokenHash, value.expiresAt],
    );
    await this.recordAudit({
      userId: value.userId,
      evento: "gestao.token.issued",
      origem: "admin",
      sucesso: true,
    });
    return tokenFrom(r.rows[0]!);
  }

  async token(id: string): Promise<GestaoUserToken | null> {
    const r = await this.db.query<TokenRow>("SELECT * FROM gestao_user_token_v2 WHERE id=$1", [id]);
    const row = r.rows[0];
    return row ? tokenFrom(row) : null;
  }

  async listTokens(userId: string): Promise<readonly GestaoUserToken[]> {
    const result = await this.db.query<TokenRow>(
      "SELECT * FROM gestao_user_token_v2 WHERE user_id=$1 ORDER BY created_at,id",
      [userId],
    );
    return result.rows.map(tokenFrom);
  }

  async tokenByHash(tokenHash: string): Promise<GestaoUserToken | null> {
    const result = await this.db.query<TokenRow>(
      "SELECT * FROM gestao_user_token_v2 WHERE token_hash=$1",
      [tokenHash],
    );
    return result.rows[0] ? tokenFrom(result.rows[0]) : null;
  }

  async consumeOauth(idHash: string, now: Date): Promise<GestaoUserOauthRecord | null> {
    const result = await this.db.query<OauthRow>(
      "UPDATE gestao_user_oauth_v2 SET consumed_at=$2 WHERE id_hash=$1 AND consumed_at IS NULL AND expires_at>GREATEST($2,clock_timestamp()) RETURNING *",
      [idHash, now],
    );
    return result.rows[0] ? oauthFrom(result.rows[0], requireCrypto(this.crypto)) : null;
  }

  async changeToken(
    token: Pick<GestaoUserToken, "id" | "userId" | "name" | "expiresAt">,
    expectedVersion: number,
    tokenHash?: string,
  ): Promise<GestaoUserToken> {
    const r = await this.db.query<TokenRow>(
      `UPDATE gestao_user_token_v2 SET nome=$4,expires_at=$5,token_hash=COALESCE($6,token_hash),
        authorization_version=authorization_version+1
       WHERE user_id=$1 AND id=$2 AND authorization_version=$3 AND revoked_at IS NULL RETURNING *`,
      [token.userId, token.id, expectedVersion, token.name, token.expiresAt, tokenHash ?? null],
    );
    const row = r.rows[0];
    if (!row) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Token de gestão mudou ou foi revogado.");
    }
    await this.recordAudit({
      userId: token.userId,
      evento: tokenHash ? "gestao.token.rotated" : "gestao.token.updated",
      origem: "admin",
      sucesso: true,
    });
    return tokenFrom(row);
  }

  async revokeToken(userId: string, tokenId: string, now: Date): Promise<void> {
    const r = await this.db.query(
      `UPDATE gestao_user_token_v2 SET revoked_at=COALESCE(revoked_at,$3),
        authorization_version=CASE WHEN revoked_at IS NULL THEN authorization_version+1 ELSE authorization_version END
       WHERE user_id=$1 AND id=$2 RETURNING id`,
      [userId, tokenId, now],
    );
    if (r.rowCount !== 1) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão indisponível.");
    }
    await this.recordAudit({
      userId,
      evento: "gestao.token.revoked",
      origem: "admin",
      sucesso: true,
    });
  }

  async saveOauth(value: {
    idHash: string;
    userId: string | null;
    grantId: string | null;
    tipo: GestaoUserOauthRecord["tipo"];
    expiresAt: Date;
    conteudo: string;
  }): Promise<void> {
    const crypto = requireCrypto(this.crypto);
    await this.db.query(
      `INSERT INTO gestao_user_oauth_v2(id_hash,user_id,grant_id,tipo,expires_at,conteudo_enc)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [
        value.idHash,
        value.userId,
        value.grantId,
        value.tipo,
        value.expiresAt,
        crypto.encrypt(value.conteudo),
      ],
    );
  }

  async currentRefreshes(userId: string, now: Date): Promise<readonly GestaoUserOauthRecord[]> {
    const crypto = requireCrypto(this.crypto);
    const rows = await this.db.query<OauthRow>(
      `SELECT o.* FROM gestao_user_oauth_v2 o
       JOIN gestao_token_grant_v2 g ON g.id=o.grant_id AND g.user_id=o.user_id
       WHERE o.user_id=$1 AND o.tipo='refresh_token' AND o.consumed_at IS NULL
       AND o.expires_at>GREATEST($2,clock_timestamp()) AND g.revoked_at IS NULL
       ORDER BY o.expires_at,o.grant_id`,
      [userId, now],
    );
    return rows.rows.map((row) => oauthFrom(row, crypto));
  }

  async oauth(idHash: string): Promise<GestaoUserOauthRecord | null> {
    const crypto = requireCrypto(this.crypto);
    const r = await this.db.query<OauthRow>(
      "SELECT * FROM gestao_user_oauth_v2 WHERE id_hash=$1 FOR UPDATE",
      [idHash],
    );
    const row = r.rows[0];
    return row ? oauthFrom(row, crypto) : null;
  }

  async recordAudit(value: {
    userId: string;
    evento: string;
    origem: string;
    sucesso: boolean;
  }): Promise<GestaoUserAudit> {
    const r = await this.db.query<AuditRow>(
      `INSERT INTO gestao_user_audit_v2(id,user_id,evento,origem,sucesso)
       VALUES($1,$2,$3,$4,$5) RETURNING *`,
      [randomUUID(), value.userId, value.evento, value.origem, value.sucesso],
    );
    return auditFrom(r.rows[0]!);
  }

  async listAudit(userId: string): Promise<readonly GestaoUserAudit[]> {
    const r = await this.db.query<AuditRow>(
      "SELECT * FROM gestao_user_audit_v2 WHERE user_id=$1 ORDER BY created_at,id",
      [userId],
    );
    return r.rows.map(auditFrom);
  }
}

export class PostgresGestaoUserRepository implements GestaoCredentialRepositoryPort {
  constructor(
    private readonly pool: pg.Pool,
    private readonly crypto?: CryptoPort,
  ) {}

  async transaction<T>(
    locks: { readonly userIds: readonly string[] },
    action: (
      store: GestaoCredentialStore & { readonly vinculos: GestaoVinculoCredentialStore },
    ) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT id FROM gestao_user_identity_v2 WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",
        [[...new Set(locks.userIds)].sort()],
      );
      const vinculos = new PostgresGestaoVinculoStore(client, this.crypto);
      const store = Object.assign(new PostgresGestaoUserStore(client, this.crypto), { vinculos });
      const result = await action(store);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
