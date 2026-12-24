import type pg from "pg";
import type { CryptoPort } from "../../../domain/ports/crypto.port.js";
import type { GestaoPersonaVinculoStore } from "../../../domain/ports/gestao-persona-vinculo.port.js";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import {
  gestaoConsentSelectionSchema,
  gestaoConsentSelectionV1Schema,
  gestaoTokenGrantPayloadSchema,
  type GestaoAccountLink,
  type GestaoAccountLinkStatus,
  type GestaoConsent,
  type GestaoConsentSelection,
  type GestaoConsentSelectionV1,
  type GestaoOriginatorKind,
  type GestaoProfile,
  type GestaoTokenGrant,
  type GestaoTokenGrantPayload,
} from "../../../domain/persona-v2/gestao-persistence.js";

interface LinkRow {
  id: string;
  persona_id: string;
  hub_origin: string;
  hub_client_id: string;
  version: number;
  status: GestaoAccountLinkStatus;
  linked_at: Date;
  unlinked_at: Date | null;
}
interface GrantRow {
  id: string;
  profile: GestaoProfile;
  originator_kind: GestaoOriginatorKind;
  originator_id: string;
  originator_version: number;
  persona_id: string | null;
  user_id: string | null;
  account_link_id: string | null;
  grant_enc: string;
  expires_at: Date | null;
  revoked_at: Date | null;
}
interface ConsentRow {
  id: string;
  profile: GestaoProfile;
  originator_kind: GestaoOriginatorKind;
  originator_id: string;
  originator_version: number;
  selection: unknown;
  expires_at: Date | null;
  revoked_at: Date | null;
}

const requireCrypto = (crypto: CryptoPort | undefined): CryptoPort => {
  if (!crypto) throw new Error("Security keyring required");
  return crypto;
};

const linkFrom = (row: LinkRow): GestaoAccountLink => ({
  id: row.id,
  personaId: row.persona_id,
  hubOrigin: row.hub_origin,
  hubClientId: row.hub_client_id,
  version: row.version,
  status: row.status,
  linkedAt: row.linked_at,
  unlinkedAt: row.unlinked_at,
});

const grantFrom = (row: GrantRow, crypto: CryptoPort): GestaoTokenGrant => ({
  id: row.id,
  profile: row.profile,
  originatorKind: row.originator_kind,
  originatorId: row.originator_id,
  originatorVersion: row.originator_version,
  personaId: row.persona_id,
  userId: row.user_id,
  accountLinkId: row.account_link_id,
  payload: gestaoTokenGrantPayloadSchema.parse(JSON.parse(crypto.decrypt(row.grant_enc))),
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
});

const consentFrom = (row: ConsentRow): GestaoConsent => ({
  id: row.id,
  profile: row.profile,
  originatorKind: row.originator_kind,
  originatorId: row.originator_id,
  originatorVersion: row.originator_version,
  selection: gestaoConsentSelectionSchema.parse(row.selection),
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
});

export class PostgresGestaoVinculoStore implements GestaoPersonaVinculoStore {
  constructor(
    private readonly db: pg.PoolClient,
    private readonly crypto?: CryptoPort,
  ) {}

  async saveAccountLink(value: {
    id: string;
    personaId: string;
    hubOrigin: string;
    hubClientId: string;
    version: number;
    status?: GestaoAccountLinkStatus;
  }): Promise<GestaoAccountLink> {
    // Serialize first-link races even before a row exists. A new approval never
    // restores the old link or the grants and consent attached to it.
    await this.db.query("SELECT id FROM persona WHERE id=$1 FOR UPDATE", [value.personaId]);
    const history = await this.db.query<Pick<LinkRow, "status" | "version">>(
      "SELECT status,version FROM gestao_persona_account_link_v2 WHERE persona_id=$1 AND hub_origin=$2 AND hub_client_id=$3 ORDER BY version DESC",
      [value.personaId, value.hubOrigin, value.hubClientId],
    );
    if (history.rows.some((row) => row.status === "active"))
      throw new PersonaV2Error("OPERATION_CONFLICT", "Já existe vínculo ativo para a conta.");
    const version = Math.max(value.version, (history.rows[0]?.version ?? 0) + 1);
    const r = await this.db.query<LinkRow>(
      `INSERT INTO gestao_persona_account_link_v2(id,persona_id,hub_origin,hub_client_id,version,status)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        value.id,
        value.personaId,
        value.hubOrigin,
        value.hubClientId,
        version,
        value.status ?? "active",
      ],
    );
    await this.db.query(
      `INSERT INTO audit_v2(id,persona_id,evento,origem,sucesso,resource_version)
       VALUES(gen_random_uuid(),$1,'management.account.linked','admin',true,$2)`,
      [value.personaId, version],
    );
    return linkFrom(r.rows[0]!);
  }

  async unlinkAccount(
    personaId: string,
    linkId: string,
    expectedVersion: number,
    now: Date,
  ): Promise<void> {
    const r = await this.db.query(
      `UPDATE gestao_persona_account_link_v2 SET status='unlinked',unlinked_at=$4,version=version+1
       WHERE persona_id=$1 AND id=$2 AND version=$3 AND status='active' RETURNING id`,
      [personaId, linkId, expectedVersion, now],
    );
    if (r.rowCount !== 1) {
      throw new PersonaV2Error("OPERATION_CONFLICT", "Vínculo de conta mudou ou já foi desfeito.");
    }
    await this.db.query(
      `UPDATE gestao_token_grant_v2 SET revoked_at=COALESCE(revoked_at,$3)
       WHERE persona_id=$1 AND account_link_id=$2 AND revoked_at IS NULL`,
      [personaId, linkId, now],
    );
    await this.revokeConsentsForAccountLink(linkId, now);
    await this.db.query(
      `INSERT INTO audit_v2(id,persona_id,evento,origem,sucesso,previous_version,resource_version)
       VALUES(gen_random_uuid(),$1,'management.account.unlinked','admin',true,$2,$3)`,
      [personaId, expectedVersion, expectedVersion + 1],
    );
  }

  async listAccountLinks(personaId: string): Promise<readonly GestaoAccountLink[]> {
    const r = await this.db.query<LinkRow>(
      "SELECT * FROM gestao_persona_account_link_v2 WHERE persona_id=$1 ORDER BY linked_at,id",
      [personaId],
    );
    return r.rows.map(linkFrom);
  }

  async saveGrant(value: {
    id: string;
    profile: GestaoProfile;
    originatorKind: GestaoOriginatorKind;
    originatorId: string;
    originatorVersion: number;
    personaId: string | null;
    userId: string | null;
    accountLinkId: string | null;
    payload: GestaoTokenGrantPayload;
    expiresAt: Date | null;
  }): Promise<GestaoTokenGrant> {
    const crypto = requireCrypto(this.crypto);
    const payload = gestaoTokenGrantPayloadSchema.parse(value.payload);
    if (
      payload.profile !== value.profile ||
      payload.originatorKind !== value.originatorKind ||
      payload.originatorId !== value.originatorId ||
      payload.originatorVersion !== value.originatorVersion ||
      payload.accountLinkId !== (value.accountLinkId ?? undefined)
    ) {
      throw new PersonaV2Error("INVALID_PLAN", "Concessão de gestão inconsistente.");
    }
    const r = await this.db.query<GrantRow>(
      `INSERT INTO gestao_token_grant_v2(id,profile,originator_kind,originator_id,originator_version,persona_id,user_id,account_link_id,grant_enc,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        value.id,
        value.profile,
        value.originatorKind,
        value.originatorId,
        value.originatorVersion,
        value.personaId,
        value.userId,
        value.accountLinkId,
        crypto.encrypt(JSON.stringify(payload)),
        value.expiresAt,
      ],
    );
    if (payload.clientRead) {
      if (
        !value.personaId ||
        value.profile !== "persona" ||
        value.originatorKind !== "persona_token" ||
        !value.accountLinkId ||
        payload.ownerRead
      )
        throw new PersonaV2Error("INVALID_PLAN", "Concessão de conta inválida.");
      await this.db.query(
        `INSERT INTO audit_v2(id,persona_id,evento,origem,sucesso,resource_version)
         VALUES(gen_random_uuid(),$1,'management.permission.issued','admin',true,$2)`,
        [value.personaId, value.originatorVersion],
      );
    }
    return grantFrom(r.rows[0]!, crypto);
  }

  async revokePersonaGrant(
    personaId: string,
    tokenId: string,
    id: string,
    now: Date,
  ): Promise<void> {
    const result = await this.db.query<{ account_link_id: string }>(
      `WITH revoked AS (
        UPDATE gestao_token_grant_v2 SET revoked_at=$4
        WHERE persona_id=$1 AND originator_id=$2 AND id=$3 AND revoked_at IS NULL
          AND profile='persona' AND originator_kind='persona_token'
        RETURNING originator_version,account_link_id
      ), audited AS (INSERT INTO audit_v2(id,persona_id,evento,origem,sucesso,resource_version)
        SELECT gen_random_uuid(),$1,'management.permission.revoked','admin',true,originator_version FROM revoked) SELECT account_link_id FROM revoked`,
      [personaId, tokenId, id, now],
    );
    const link = result.rows[0]?.account_link_id;
    if (!link) throw new PersonaV2Error("OPERATION_CONFLICT", "Permissão já alterada.");
    await this.revokeConsentsForAccountLink(link, now, tokenId);
  }

  async grant(id: string): Promise<GestaoTokenGrant | null> {
    const crypto = requireCrypto(this.crypto);
    const r = await this.db.query<GrantRow>("SELECT * FROM gestao_token_grant_v2 WHERE id=$1", [
      id,
    ]);
    const row = r.rows[0];
    return row ? grantFrom(row, crypto) : null;
  }

  async grantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    originatorVersion: number,
  ): Promise<readonly GestaoTokenGrant[]> {
    const crypto = requireCrypto(this.crypto);
    const r = await this.db.query<GrantRow>(
      `SELECT * FROM gestao_token_grant_v2
       WHERE originator_kind=$1 AND originator_id=$2 AND originator_version=$3
       ORDER BY created_at,id`,
      [originatorKind, originatorId, originatorVersion],
    );
    return r.rows.map((row) => grantFrom(row, crypto));
  }

  async revokeGrantsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number> {
    const r = await this.db.query(
      `UPDATE gestao_token_grant_v2 SET revoked_at=COALESCE(revoked_at,$3)
       WHERE originator_kind=$1 AND originator_id=$2 AND revoked_at IS NULL`,
      [originatorKind, originatorId, now],
    );
    return r.rowCount ?? 0;
  }

  async saveConsent(value: {
    id: string;
    profile: GestaoProfile;
    originatorKind: GestaoOriginatorKind;
    originatorId: string;
    originatorVersion: number;
    selection: GestaoConsentSelection;
    expiresAt: Date | null;
  }): Promise<GestaoConsent> {
    const selection = gestaoConsentSelectionSchema.parse(value.selection);
    const r = await this.db.query<ConsentRow>(
      `INSERT INTO gestao_consent_v2(id,profile,originator_kind,originator_id,originator_version,selection,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        value.id,
        value.profile,
        value.originatorKind,
        value.originatorId,
        value.originatorVersion,
        JSON.stringify(selection),
        value.expiresAt,
      ],
    );
    return consentFrom(r.rows[0]!);
  }

  async consent(id: string): Promise<GestaoConsent | null> {
    const r = await this.db.query<ConsentRow>("SELECT * FROM gestao_consent_v2 WHERE id=$1", [id]);
    const row = r.rows[0];
    return row ? consentFrom(row) : null;
  }

  async revokeGrant(id: string, now: Date): Promise<void> {
    const result = await this.db.query(
      "UPDATE gestao_token_grant_v2 SET revoked_at=COALESCE(revoked_at,$2) WHERE id=$1",
      [id, now],
    );
    if (result.rowCount !== 1)
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão de gestão indisponível.");
  }

  async grantsForAccountLink(accountLinkId: string): Promise<readonly GestaoTokenGrant[]> {
    const crypto = requireCrypto(this.crypto);
    const result = await this.db.query<GrantRow>(
      "SELECT * FROM gestao_token_grant_v2 WHERE account_link_id=$1 ORDER BY created_at,id",
      [accountLinkId],
    );
    return result.rows.map((row) => grantFrom(row, crypto));
  }

  async consentsForOriginator(
    kind: GestaoOriginatorKind,
    id: string,
    version: number,
  ): Promise<readonly GestaoConsent[]> {
    const result = await this.db.query<ConsentRow>(
      "SELECT * FROM gestao_consent_v2 WHERE originator_kind=$1 AND originator_id=$2 AND originator_version=$3 ORDER BY id",
      [kind, id, version],
    );
    return result.rows.map(consentFrom);
  }

  async revokeConsentsForAccountLink(
    accountLinkId: string,
    now: Date,
    tokenId?: string,
  ): Promise<number> {
    const result = await this.db.query<ConsentRow>(
      `SELECT * FROM gestao_consent_v2 WHERE revoked_at IS NULL AND
       ($3::uuid IS NULL OR (originator_kind='persona_token' AND originator_id=$3)) AND
       (selection @> $1::jsonb OR selection @> $2::jsonb) ORDER BY id FOR UPDATE`,
      [
        JSON.stringify({ entries: [{ accountLinkId }] }),
        JSON.stringify({ accountLinkIds: [accountLinkId] }),
        tokenId ?? null,
      ],
    );
    for (const row of result.rows) {
      // A redução de um consentimento V1 precisa continuar legível durante a coexistência.
      const previous = gestaoConsentSelectionV1Schema.safeParse(row.selection);
      const selection: GestaoConsentSelection | GestaoConsentSelectionV1 = previous.success
        ? {
            ...previous.data,
            accountLinkIds: previous.data.accountLinkIds.filter((id) => id !== accountLinkId),
          }
        : {
            entries: consentFrom(row).selection.entries.filter(
              (entry) => entry.accountLinkId !== accountLinkId,
            ),
          };
      const remaining =
        "entries" in selection ? selection.entries.length : selection.accountLinkIds.length;
      await this.db.query(
        "UPDATE gestao_consent_v2 SET selection=$2, revoked_at=$3 WHERE id=$1 AND revoked_at IS NULL",
        [row.id, JSON.stringify(selection), remaining ? null : now],
      );
    }
    return result.rows.length;
  }

  async revokeConsentsForOriginator(
    originatorKind: GestaoOriginatorKind,
    originatorId: string,
    now: Date,
  ): Promise<number> {
    const r = await this.db.query(
      `UPDATE gestao_consent_v2 SET revoked_at=COALESCE(revoked_at,$3)
       WHERE originator_kind=$1 AND originator_id=$2 AND revoked_at IS NULL`,
      [originatorKind, originatorId, now],
    );
    return r.rowCount ?? 0;
  }
}
