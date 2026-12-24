import { GestaoFonteCadastro } from "../../src/application/persona-v2/gestao-fonte-cadastro.js";
import { sourceVerifySchema } from "../../src/application/persona-v2/source-registration.js";
import { createPostgresGestaoCadastroStore } from "../../src/infrastructure/persistence/persona-v2/postgres-gestao-cadastro.js";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import { PostgresPersonaRepository } from "../../src/infrastructure/persistence/persona-v2/repository.js";
import { PostgresSourceCredentials } from "../../src/infrastructure/persistence/persona-v2/source-credentials.js";
import { PostgresGestaoUserRepository } from "../../src/infrastructure/persistence/persona-v2/gestao-user.js";
import { PostgresPersonaEphemeralWorker } from "../../src/infrastructure/persistence/persona-v2/ephemeral-worker.js";
import { PersonaEphemeralWorker } from "../../src/application/persona-v2/ephemeral-worker.js";
import { PostgresPersonaVaultRotationStore } from "../../src/infrastructure/persistence/persona-v2/vault-rotation.js";
import { PersonaVaultRotation } from "../../src/application/persona-v2/vault-rotation.js";
import { NodeCryptoAdapter } from "../../src/infrastructure/crypto/node-crypto.adapter.js";
import { parsePermissions } from "../../src/domain/persona-v2/permissions-schema.js";
import type { Source } from "../../src/domain/persona-v2/model.js";
import {
  GESTAO_PREVIEW_TTL_MS,
  gestaoConsentSelectionV1Schema,
} from "../../src/domain/persona-v2/gestao-persistence.js";

const base = new URL(personaV2TestDatabaseUrl());
const adminUrl = new URL(base);
adminUrl.pathname = "/postgres";
const admin = new pg.Pool({ connectionString: adminUrl.toString() });
const old = new NodeCryptoAdapter("a".repeat(64), "initial");
const current = new NodeCryptoAdapter("b".repeat(64), "rotated", { initial: "a".repeat(64) });
const emptyPermissions = {
  sourceIds: [] as string[],
  skills: [] as never[],
  externalOperationIds: [] as string[],
  administrative: [] as never[],
};
const hash = (value: string = randomUUID()): string =>
  createHash("sha256").update(value).digest("hex");

beforeAll(async () => {
  await admin.query(
    "DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='persona_v2_vault_operator') THEN CREATE ROLE persona_v2_vault_operator NOLOGIN; END IF; END $$",
  );
});
afterAll(async () => {
  await admin.end();
});

async function fixture() {
  const name = `persona_gestao_${randomUUID().replaceAll("-", "")}_test`;
  const url = new URL(base);
  url.pathname = `/${name}`;
  await admin.query(`CREATE DATABASE "${name}"`);
  const db = new pg.Pool({ connectionString: url.toString() });
  // Release each isolated database before the next case starts. A single
  // suite-level cleanup can otherwise queue eleven checkpoints in one hook.
  onTestFinished(async () => {
    await db.end();
    await admin.query(`DROP DATABASE "${name}"`);
  });
  await applyPersonaMigrations(url.toString());
  const ownerId = randomUUID();
  const personaId = randomUUID();
  const tokenId = randomUUID();
  const physicalId = randomUUID();
  const credentialId = randomUUID();
  const fonteId = randomUUID();
  await db.query(
    "INSERT INTO responsavel(id,hub_origin,hub_client_id) VALUES($1,'https://hub.fixture.test','gestao-owner')",
    [ownerId],
  );
  await db.query(
    "INSERT INTO persona(id,responsavel_id,nome,especialidade) VALUES($1,$2,'Gestão','SQL')",
    [personaId, ownerId],
  );
  await db.query(
    "INSERT INTO persona_token(id,persona_id,nome,token_hash,permissoes,delegacao) VALUES($1,$2,'Fixture',$3,$4,$4)",
    [tokenId, personaId, hash(), JSON.stringify(emptyPermissions)],
  );
  await db.query("INSERT INTO fonte_fisica(id,identity_hash) VALUES($1,$2)", [physicalId, hash()]);
  await db.query(
    "INSERT INTO fonte_credencial(id,persona_id,email_enc,senha_enc,client_token_enc) VALUES($1,$2,$3,$3,$3)",
    [credentialId, personaId, old.encrypt("source-secret")],
  );
  await db.query(
    `INSERT INTO fonte(id,persona_id,fonte_fisica_id,credencial_id,agent_id,banco,dialeto,nome,finalidade,ambiente)
     VALUES($1,$2,$3,$4,$5,'fixture','postgres','Vendas','Teste','test')`,
    [fonteId, personaId, physicalId, credentialId, randomUUID()],
  );
  const repo = new PostgresPersonaRepository(db, old);
  const users = new PostgresGestaoUserRepository(db, old);
  const source = async (): Promise<Source> => {
    const listed = await repo.transaction({ personaIds: [personaId], tokenIds: [] }, (tx) =>
      tx.listSources(personaId),
    );
    return listed[0]!;
  };
  return { db, name, url, repo, users, ownerId, personaId, tokenId, fonteId, source };
}

it("V10: comprovante não bloqueia exclusão elegível e a chave da tentativa não recria a fonte", async () => {
  const f = await fixture();
  const attemptId = randomUUID();
  await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, async (tx) => {
    await tx.gestaoFonte!.saveSourceClient({
      fonteId: f.fonteId,
      personaId: f.personaId,
      hubOrigin: "https://hub.fixture.test",
      hubClientId: "filial-sul",
      identityRevision: 1,
      verifiedAt: new Date(),
    });
    await tx.gestaoFonte!.recordAttempt({
      attemptId,
      personaId: f.personaId,
      ownerId: f.ownerId,
      fonteId: f.fonteId,
      contentHash: hash("commit"),
      state: "committed",
      resultado: { fonteId: f.fonteId },
    });
  });
  const listed = await f.source();
  await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
    tx.deleteSource(listed, listed.authorizationVersion),
  );
  expect((await f.db.query("SELECT id FROM fonte WHERE id=$1", [f.fonteId])).rowCount).toBe(0);
  expect(
    (await f.db.query("SELECT fonte_id FROM gestao_fonte_client_v2 WHERE fonte_id=$1", [f.fonteId]))
      .rowCount,
  ).toBe(0);
  const receipt = await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
    tx.gestaoFonte!.attempt(f.personaId, attemptId),
  );
  expect(receipt).toMatchObject({ state: "committed", fonteId: f.fonteId });
  await expect(
    f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
      tx.gestaoFonte!.recordAttempt({
        attemptId,
        personaId: f.personaId,
        ownerId: f.ownerId,
        fonteId: randomUUID(),
        contentHash: hash("other"),
        state: "committed",
        resultado: {},
      }),
    ),
  ).rejects.toThrow(/conteúdo diferente/);
  const replay = await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
    tx.gestaoFonte!.recordAttempt({
      attemptId,
      personaId: f.personaId,
      ownerId: f.ownerId,
      fonteId: f.fonteId,
      contentHash: hash("commit"),
      state: "committed",
      resultado: { fonteId: f.fonteId },
    }),
  );
  expect(replay.fonteId).toBe(f.fonteId);
  expect((await f.db.query("SELECT id FROM fonte WHERE id=$1", [f.fonteId])).rowCount).toBe(0);
});

it("V13: transação local atômica, isolamento de perfis, limpeza e falha de chave", async () => {
  const f = await fixture();
  const otherOwner = randomUUID();
  const otherPersona = randomUUID();
  await f.db.query(
    "INSERT INTO responsavel(id,hub_origin,hub_client_id) VALUES($1,'https://hub.fixture.test','other-owner')",
    [otherOwner],
  );
  await f.db.query(
    "INSERT INTO persona(id,responsavel_id,nome,especialidade) VALUES($1,$2,'Outra','SQL')",
    [otherPersona, otherOwner],
  );
  const previewId = randomUUID();
  const attemptId = randomUUID();
  const expiresAt = new Date(Date.now() + GESTAO_PREVIEW_TTL_MS - 60_000);
  const context = {
    personaId: f.personaId,
    ownerId: f.ownerId,
    attemptId,
    revision: 1,
    hubOrigin: "https://hub.fixture.test",
    sourceClientId: "filial-sul",
    expiresAt: expiresAt.toISOString(),
  };
  await expect(
    f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, async (tx) => {
      await tx.gestaoFonte!.savePreview({
        id: previewId,
        personaId: f.personaId,
        ownerId: f.ownerId,
        attemptId,
        hubOrigin: context.hubOrigin,
        sourceClientId: context.sourceClientId,
        revision: 1,
        context,
        expiresAt,
      });
      await tx.gestaoFonte!.recordAttempt({
        attemptId,
        personaId: f.personaId,
        ownerId: f.ownerId,
        fonteId: null,
        contentHash: hash("preview"),
        state: "uncertain",
        resultado: { stage: "hub" },
      });
      throw new Error("audit boom");
    }),
  ).rejects.toThrow("audit boom");
  expect((await f.db.query("SELECT id FROM gestao_fonte_preview_v2")).rowCount).toBe(0);
  expect((await f.db.query("SELECT attempt_id FROM gestao_fonte_attempt_v2")).rowCount).toBe(0);

  await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, async (tx) => {
    await tx.gestaoFonte!.savePreview({
      id: previewId,
      personaId: f.personaId,
      ownerId: f.ownerId,
      attemptId,
      hubOrigin: context.hubOrigin,
      sourceClientId: context.sourceClientId,
      revision: 1,
      context,
      expiresAt,
    });
    await tx.gestaoFonte!.recordAttempt({
      attemptId,
      personaId: f.personaId,
      ownerId: f.ownerId,
      fonteId: null,
      contentHash: hash("preview"),
      state: "uncertain",
      resultado: { stage: "hub" },
    });
  });
  const hidden = await f.repo.transaction({ personaIds: [otherPersona], tokenIds: [] }, (tx) =>
    tx.gestaoFonte!.preview(previewId, otherPersona),
  );
  expect(hidden).toBeNull();
  const visible = await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
    tx.gestaoFonte!.preview(previewId, f.personaId),
  );
  expect(visible?.sourceClientId).toBe("filial-sul");

  const userA = { id: randomUUID(), hubOrigin: "https://hub.fixture.test", hubUserId: "owner-a" };
  const userB = { id: randomUUID(), hubOrigin: "https://hub.fixture.test", hubUserId: "owner-b" };
  await f.users.transaction({ userIds: [] }, (store) => store.saveUser(userA));
  await f.users.transaction({ userIds: [] }, (store) => store.saveUser(userB));
  await f.users.transaction({ userIds: [userA.id] }, (store) =>
    store.recordAudit({ userId: userA.id, evento: "gestao.login", origem: "admin", sucesso: true }),
  );
  const auditB = await f.users.transaction({ userIds: [userB.id] }, (store) =>
    store.listAudit(userB.id),
  );
  expect(auditB).toEqual([]);
  const auditA = await f.users.transaction({ userIds: [userA.id] }, (store) =>
    store.listAudit(userA.id),
  );
  expect(auditA).toHaveLength(1);
  expect((await f.db.query("SELECT id FROM audit_v2")).rowCount).toBe(0);

  await expect(
    f.db.query("DELETE FROM gestao_fonte_attempt_v2 WHERE attempt_id=$1", [attemptId]),
  ).rejects.toThrow(/Uncertain attempt/);

  await f.db.query(
    `INSERT INTO gestao_fonte_preview_v2(id,persona_id,owner_id,attempt_id,hub_origin,source_client_id,revision,contexto_enc,created_at,expires_at)
     VALUES($1,$2,$3,$4,'https://hub.fixture.test','filial-norte',1,$5,clock_timestamp()-interval '2 minutes',clock_timestamp()-interval '1 second')`,
    [randomUUID(), f.personaId, f.ownerId, randomUUID(), old.encrypt("expired-preview")],
  );
  const expiredOauth = hash();
  const liveOauth = hash();
  await f.db.query(
    "INSERT INTO gestao_user_oauth_v2(id_hash,tipo,expires_at,conteudo_enc) VALUES($1,'transaction',clock_timestamp()-interval '1 second',$2)",
    [expiredOauth, old.encrypt("expired-oauth")],
  );
  await f.db.query(
    "INSERT INTO gestao_user_oauth_v2(id_hash,tipo,expires_at,conteudo_enc) VALUES($1,'transaction',now()+interval '15 minutes',$2)",
    [liveOauth, old.encrypt("live-oauth")],
  );
  const worker = new PersonaEphemeralWorker(
    new PostgresPersonaEphemeralWorker(f.db),
    randomUUID(),
    () => new Date(),
  );
  const cleaned = await worker.runOnce();
  expect(cleaned.deleted?.gestaoPreviews).toBe(1);
  expect(cleaned.deleted?.gestaoUserOauthRecords).toBe(1);
  expect((await f.db.query("SELECT attempt_id FROM gestao_fonte_attempt_v2")).rowCount).toBe(1);
  expect((await f.db.query("SELECT id_hash FROM gestao_user_oauth_v2")).rows).toEqual([
    { id_hash: liveOauth },
  ]);

  const rotatedFingerprint = current.keyFingerprints().rotated;
  expect(rotatedFingerprint).toMatch(/^[a-f0-9]{64}$/);
  await f.db.query(
    "INSERT INTO persona_vault_key_binding_v2(key_id,fingerprint) VALUES('rotated',$1)",
    [rotatedFingerprint],
  );
  await f.db.query(
    "INSERT INTO persona_vault_active_key_v2(singleton,key_id) VALUES(true,'rotated')",
  );
  const failedAttempt = randomUUID();
  await expect(
    f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
      tx.gestaoFonte!.savePreview({
        id: randomUUID(),
        personaId: f.personaId,
        ownerId: f.ownerId,
        attemptId: failedAttempt,
        hubOrigin: context.hubOrigin,
        sourceClientId: "filial-sul",
        revision: 1,
        context: { ...context, attemptId: failedAttempt, expiresAt: expiresAt.toISOString() },
        expiresAt,
      }),
    ),
  ).rejects.toThrow(/Cipher key differs|active persona vault key/);
});

it("V13: rotação recifra prévia, concessão e oauth de gestão", async () => {
  const f = await fixture();
  const previewId = randomUUID();
  const attemptId = randomUUID();
  const expiresAt = new Date(Date.now() + GESTAO_PREVIEW_TTL_MS - 60_000);
  const grantId = randomUUID();
  await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [f.tokenId] }, async (tx) => {
    await tx.gestaoFonte!.savePreview({
      id: previewId,
      personaId: f.personaId,
      ownerId: f.ownerId,
      attemptId,
      hubOrigin: "https://hub.fixture.test",
      sourceClientId: "filial-sul",
      revision: 1,
      context: {
        personaId: f.personaId,
        ownerId: f.ownerId,
        attemptId,
        revision: 1,
        hubOrigin: "https://hub.fixture.test",
        sourceClientId: "filial-sul",
        expiresAt: expiresAt.toISOString(),
      },
      expiresAt,
    });
    await tx.gestaoVinculos!.saveGrant({
      id: grantId,
      profile: "persona",
      originatorKind: "persona_token",
      originatorId: f.tokenId,
      originatorVersion: 1,
      personaId: f.personaId,
      userId: null,
      accountLinkId: null,
      payload: {
        profile: "persona",
        originatorKind: "persona_token",
        originatorId: f.tokenId,
        originatorVersion: 1,
        actions: ["consultar_pedidos"],
        agentIds: [],
      },
      expiresAt: null,
    });
  });
  await f.db.query(
    "INSERT INTO gestao_user_oauth_v2(id_hash,tipo,expires_at,conteudo_enc) VALUES($1,'transaction',now()+interval '15 minutes',$2)",
    [hash(), old.encrypt("gestao-oauth")],
  );
  const store = new PostgresPersonaVaultRotationStore(f.url.toString());
  const rotation = new PersonaVaultRotation(store, current);
  const result = await rotation.run({
    apply: true,
    keyId: "rotated",
    confirmDatabase: f.name,
  });
  expect(result.status).toBe("completed");
  const preview = (
    await f.db.query<{ contexto_enc: string }>("SELECT contexto_enc FROM gestao_fonte_preview_v2")
  ).rows[0];
  expect(preview?.contexto_enc).toMatch(/^v2\.rotated\./);
  expect(JSON.parse(current.decrypt(preview!.contexto_enc))).toMatchObject({
    sourceClientId: "filial-sul",
  });
  const grant = (
    await f.db.query<{ grant_enc: string }>("SELECT grant_enc FROM gestao_token_grant_v2")
  ).rows[0];
  expect(grant?.grant_enc).toMatch(/^v2\.rotated\./);
  expect(JSON.parse(current.decrypt(grant!.grant_enc)).actions).toEqual(["consultar_pedidos"]);
});

it("V23: concessões de gestão ficam fora do JSON de permissões e revogação do originador persiste", async () => {
  const f = await fixture();
  const stored = (
    await f.db.query<{ permissoes: unknown }>("SELECT permissoes FROM persona_token WHERE id=$1", [
      f.tokenId,
    ])
  ).rows[0];
  expect(parsePermissions(stored!.permissoes)).toEqual(emptyPermissions);
  expect(() => parsePermissions({ ...emptyPermissions, management: [] })).toThrow();
  const grantId = randomUUID();
  const consentId = randomUUID();
  await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [f.tokenId] }, async (tx) => {
    await tx.gestaoVinculos!.saveGrant({
      id: grantId,
      profile: "persona",
      originatorKind: "persona_token",
      originatorId: f.tokenId,
      originatorVersion: 1,
      personaId: f.personaId,
      userId: null,
      accountLinkId: null,
      payload: {
        profile: "persona",
        originatorKind: "persona_token",
        originatorId: f.tokenId,
        originatorVersion: 1,
        actions: ["solicitar_acesso"],
        agentIds: [],
      },
      expiresAt: null,
    });
    await tx.gestaoVinculos!.saveConsent({
      id: consentId,
      profile: "persona",
      originatorKind: "persona_token",
      originatorId: f.tokenId,
      originatorVersion: 1,
      selection: { entries: [] },
      expiresAt: null,
    });
  });
  const emptyConsent = await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
    tx.gestaoVinculos!.consent(consentId),
  );
  expect(emptyConsent?.selection.entries).toEqual([]);
  await f.db.query(
    "UPDATE persona_token SET authorization_version=authorization_version+1,nome='editado-legado' WHERE id=$1",
    [f.tokenId],
  );
  const afterLegacy = (
    await f.db.query<{ revoked_at: Date | null; permissoes: unknown }>(
      "SELECT g.revoked_at,t.permissoes FROM gestao_token_grant_v2 g JOIN persona_token t ON t.id=g.originator_id WHERE g.id=$1",
      [grantId],
    )
  ).rows[0];
  expect(afterLegacy?.revoked_at).toBeInstanceOf(Date);
  expect(parsePermissions(afterLegacy!.permissoes)).toEqual(emptyPermissions);
  const consent = (
    await f.db.query<{ revoked_at: Date | null }>(
      "SELECT revoked_at FROM gestao_consent_v2 WHERE id=$1",
      [consentId],
    )
  ).rows[0];
  expect(consent?.revoked_at).toBeInstanceOf(Date);
  const tokens = await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
    tx.listTokens(f.personaId),
  );
  const token = tokens[0]!;
  await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [token.id] }, (tx) =>
    tx.changeToken({ ...token, name: "novo" }, token.authorizationVersion),
  );
  const stillRevoked = (
    await f.db.query<{ revoked_at: Date | null }>(
      "SELECT revoked_at FROM gestao_token_grant_v2 WHERE id=$1",
      [grantId],
    )
  ).rows[0];
  expect(stillRevoked?.revoked_at).toBeInstanceOf(Date);
  const versioned = await f.repo.transaction({ personaIds: [f.personaId], tokenIds: [] }, (tx) =>
    tx.gestaoVinculos!.grantsForOriginator("persona_token", f.tokenId, 1),
  );
  expect(versioned[0]?.revokedAt).toBeInstanceOf(Date);
});

it("V08: consumo OAuth é único entre transações, com leitura do token pelo hash e pelo titular", async () => {
  const { users } = await fixture();
  const userId = randomUUID(),
    tokenId = randomUUID(),
    idHash = hash(),
    tokenHash = hash();
  await users.transaction({ userIds: [userId] }, async (tx) => {
    await tx.saveUser({
      id: userId,
      hubOrigin: "https://hub.fixture.test",
      hubUserId: randomUUID(),
    });
    await tx.issueToken({ id: tokenId, userId, name: "titular", tokenHash, expiresAt: null });
    expect((await tx.listTokens(userId)).map((token) => token.id)).toEqual([tokenId]);
    expect((await tx.tokenByHash(tokenHash))?.id).toBe(tokenId);
    await tx.saveOauth({
      idHash,
      userId,
      grantId: null,
      tipo: "transaction",
      expiresAt: new Date(Date.now() + 60000),
      conteudo: "oauth-teste",
    });
  });
  const consume = () =>
    users.transaction({ userIds: [] }, (tx) => tx.consumeOauth(idHash, new Date()));
  const results = await Promise.all([consume(), consume()]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(results.find(Boolean)?.conteudo).toBe("oauth-teste");
});
it("V23: leitores estritos mantêm seleção V1 reduzida, edição e revogação entre versões", async () => {
  const { db, repo, personaId, tokenId } = await fixture();
  const first = randomUUID(),
    second = randomUUID(),
    id = randomUUID(),
    agentId = randomUUID();
  const locks = { personaIds: [personaId], tokenIds: [tokenId] };
  const previous = gestaoConsentSelectionV1Schema.parse({
    accountLinkIds: [first, second],
    actions: ["consultar", "solicitar"],
    agentIds: [agentId],
  });
  await repo.transaction(locks, async (tx) => {
    for (const linkId of previous.accountLinkIds)
      await tx.gestaoVinculos!.saveAccountLink({
        id: linkId,
        personaId,
        hubOrigin: "https://hub.fixture.test",
        hubClientId: linkId,
        version: 1,
      });
  });
  await db.query(
    "INSERT INTO gestao_consent_v2 (id,profile,originator_kind,originator_id,originator_version,selection) VALUES ($1,'persona','persona_token',$2,1,$3)",
    [id, tokenId, JSON.stringify(previous)],
  );
  const readPrevious = async () => {
    const { rows } = await db.query<{ selection: unknown; revoked_at: Date | null }>(
      "SELECT selection, revoked_at FROM gestao_consent_v2 WHERE id=$1",
      [id],
    );
    return {
      selection: gestaoConsentSelectionV1Schema.parse(rows[0]!.selection),
      revokedAt: rows[0]!.revoked_at,
    };
  };
  const readCurrent = () => repo.transaction(locks, (tx) => tx.gestaoVinculos!.consent(id));
  expect((await readCurrent())?.selection.entries.map((entry) => entry.accountLinkId)).toEqual([
    first,
    second,
  ]);
  await repo.transaction(locks, (tx) =>
    tx.gestaoVinculos!.unlinkAccount(personaId, first, 1, new Date()),
  );
  const reduced = await readPrevious();
  const audit = await db.query(
    `SELECT evento,previous_version,resource_version FROM audit_v2
     WHERE persona_id=$1 AND evento LIKE 'management.account.%' ORDER BY evento`,
    [personaId],
  );
  expect(audit.rows).toEqual([
    { evento: "management.account.linked", previous_version: null, resource_version: 1 },
    { evento: "management.account.linked", previous_version: null, resource_version: 1 },
    { evento: "management.account.unlinked", previous_version: 1, resource_version: 2 },
  ]);
  expect(reduced).toEqual({
    selection: { ...previous, accountLinkIds: [second] },
    revokedAt: null,
  });
  const edited = gestaoConsentSelectionV1Schema.parse({
    ...reduced.selection,
    actions: ["consultar"],
    agentIds: [],
  });
  await db.query("UPDATE gestao_consent_v2 SET selection=$2 WHERE id=$1 AND revoked_at IS NULL", [
    id,
    JSON.stringify(edited),
  ]);
  const expected = {
    entries: [
      {
        accountLinkId: second,
        accountLinkVersion: 1,
        actions: ["consultar"],
        agentIds: [],
        newAgentIds: "none",
      },
    ],
  };
  expect((await readCurrent())?.selection).toEqual(expected);
  await db.query(
    "UPDATE persona_token SET revoked_at=clock_timestamp(),authorization_version=authorization_version+1 WHERE id=$1",
    [tokenId],
  );
  const revoked = await readPrevious();
  expect(revoked.selection).toEqual(edited);
  expect(revoked.revokedAt).toBeInstanceOf(Date);
  expect(await readCurrent()).toMatchObject({ selection: expected, revokedAt: revoked.revokedAt });
});

it("V23: leitor de gestão recusa seleção incompleta e conserva revogação do token administrativo", async () => {
  const { db, users } = await fixture();
  const userId = randomUUID(),
    tokenId = randomUUID(),
    consentId = randomUUID(),
    tokenHash = hash();
  const locks = { userIds: [userId] };
  await users.transaction(locks, async (tx) => {
    await tx.saveUser({
      id: userId,
      hubOrigin: "https://hub.fixture.test",
      hubUserId: randomUUID(),
    });
    await tx.issueToken({ id: tokenId, userId, name: "Gestão", tokenHash, expiresAt: null });
    await tx.vinculos.saveConsent({
      id: consentId,
      profile: "gestao",
      originatorKind: "gestao_token",
      originatorId: tokenId,
      originatorVersion: 1,
      selection: { entries: [] },
      expiresAt: null,
    });
  });
  const read = () => users.transaction(locks, (tx) => tx.vinculos.consent(consentId));
  const writePrevious = async (selection: unknown) =>
    db.query("UPDATE gestao_consent_v2 SET selection=$2 WHERE id=$1 AND revoked_at IS NULL", [
      consentId,
      JSON.stringify(selection),
    ]);
  await writePrevious({ actions: ["consultar"], agentIds: [randomUUID()] });
  await expect(read()).rejects.toMatchObject({ name: "ZodError" });
  const previous = gestaoConsentSelectionV1Schema.parse({
    accountLinkIds: [],
    actions: ["consultar"],
    agentIds: [randomUUID()],
  });
  await writePrevious(previous);
  expect((await read())?.selection).toEqual({ entries: [] });
  await users.transaction(locks, (tx) => tx.revokeToken(userId, tokenId, new Date()));
  const revoked = await read();
  expect(revoked?.revokedAt).toBeInstanceOf(Date);
  const { rows } = await db.query<{ selection: unknown; revoked_at: Date }>(
    "SELECT selection,revoked_at FROM gestao_consent_v2 WHERE id=$1",
    [consentId],
  );
  expect(gestaoConsentSelectionV1Schema.parse(rows[0]!.selection)).toEqual(previous);
  expect(rows[0]!.revoked_at).toEqual(revoked?.revokedAt);
  await users.transaction(locks, (tx) => tx.revokeToken(userId, tokenId, new Date()));
  expect(await read()).toEqual(revoked);
});

it("Revogar uma concessão preserva a outra conta, o vínculo e os demais tokens", async () => {
  const { repo, personaId, tokenId } = await fixture();
  const first = randomUUID(),
    second = randomUUID();
  const locks = { personaIds: [personaId], tokenIds: [tokenId] };
  await repo.transaction(locks, async (tx) => {
    const links = tx.gestaoVinculos!;
    for (const id of [first, second]) {
      await links.saveAccountLink({
        id,
        personaId,
        hubOrigin: "https://hub.fixture.test",
        hubClientId: id,
        version: 1,
      });
    }
    await links.saveConsent({
      id: randomUUID(),
      profile: "persona",
      originatorKind: "persona_token",
      originatorId: tokenId,
      originatorVersion: 1,
      expiresAt: null,
      selection: {
        entries: [first, second].map((accountLinkId) => ({
          accountLinkId,
          accountLinkVersion: 1,
          actions: ["consultar"],
          agentIds: [],
          newAgentIds: "none",
        })),
      },
    });

    const ref = {
      profile: "persona",
      originatorKind: "persona_token",
      originatorId: tokenId,
      originatorVersion: 1,
      accountLinkId: first,
    } as const;
    const id = randomUUID();
    await links.saveGrant({
      ...ref,
      id,
      personaId,
      userId: null,
      expiresAt: null,
      payload: { ...ref, actions: ["consultar"], agentIds: [] },
    });
    const unrelated = randomUUID();
    await links.saveConsent({
      id: unrelated,
      profile: "persona",
      originatorKind: "persona_token",
      originatorId: randomUUID(),
      originatorVersion: 1,
      expiresAt: null,
      selection: {
        entries: [
          {
            accountLinkId: first,
            accountLinkVersion: 1,
            actions: ["consultar"],
            agentIds: [],
            newAgentIds: "none",
          },
        ],
      },
    });
    await links.revokePersonaGrant!(personaId, tokenId, id, new Date());
    expect((await links.consent(unrelated))?.selection.entries[0]?.accountLinkId).toBe(first);
    expect(
      (await links.consentsForOriginator("persona_token", tokenId, 1))[0]?.selection.entries.map(
        (e) => e.accountLinkId,
      ),
    ).toEqual([second]);
    expect((await links.listAccountLinks(personaId)).every((l) => l.status === "active")).toBe(
      true,
    );
  });
});

it("V23: desvinculação parcial preserva somente a outra conta no consentimento PostgreSQL", async () => {
  const { repo, personaId, tokenId } = await fixture();
  const first = randomUUID(),
    second = randomUUID();
  const locks = { personaIds: [personaId], tokenIds: [tokenId] };
  await repo.transaction(locks, async (tx) => {
    const links = tx.gestaoVinculos!;
    for (const id of [first, second]) {
      await links.saveAccountLink({
        id,
        personaId,
        hubOrigin: "https://hub.fixture.test",
        hubClientId: id,
        version: 1,
      });
    }
    await links.saveConsent({
      id: randomUUID(),
      profile: "persona",
      originatorKind: "persona_token",
      originatorId: tokenId,
      originatorVersion: 1,
      expiresAt: null,
      selection: {
        entries: [first, second].map((accountLinkId) => ({
          accountLinkId,
          accountLinkVersion: 1,
          actions: ["consultar"],
          agentIds: [],
          newAgentIds: "none",
        })),
      },
    });
    await links.unlinkAccount(personaId, first, 1, new Date());
  });
  const list = () =>
    repo.transaction(locks, (tx) =>
      tx.gestaoVinculos!.consentsForOriginator("persona_token", tokenId, 1),
    );
  expect((await list())[0]?.selection.entries.map((entry) => entry.accountLinkId)).toEqual([
    second,
  ]);
  await repo.transaction(locks, (tx) =>
    tx.gestaoVinculos!.unlinkAccount(personaId, second, 1, new Date()),
  );
  expect((await list())[0]?.revokedAt).toBeInstanceOf(Date);
});

it("V06: uma tentativa entre concorrentes grava prévia, credencial, fonte, cliente e recibo atômicos", async () => {
  const f = await fixture();
  const { personaId, ownerId } = f;
  const source = {
    ...(await f.source()),
    id: randomUUID(),
    credentialId: randomUUID(),
    identityHash: hash(),
    identityVerifiedAt: new Date().toISOString(),
  };
  const previewId = randomUUID(),
    attemptId = randomUUID(),
    contentHash = hash(),
    sourceClientId = randomUUID(),
    hubOrigin = "https://hub.fixture.test";
  const expiresAt = new Date(Date.now() + 300000);
  const locks = { personaIds: [personaId], tokenIds: [] };
  const common = { personaId, ownerId, attemptId, hubOrigin, sourceClientId, revision: 1 };
  await f.repo.transaction(locks, async (tx) => {
    const store = tx.gestaoFonte!;
    await store.recordAttempt({
      attemptId,
      personaId,
      ownerId,
      fonteId: null,
      state: "preview",
      contentHash,
      resultado: {},
    });
    await store.savePreview({
      ...common,
      id: previewId,
      expiresAt,
      secretCipher: old.encrypt("source-private"),
      context: {
        ...common,
        identityHash: source.identityHash,
        database: source.database,
        dialect: source.dialect,
        agentId: source.agentId,
        expiresAt: expiresAt.toISOString(),
      },
    });
  });
  const attempt = {
    attemptId,
    ownerId,
    fonteId: source.id,
    contentHash,
    resultado: { status: "saved" },
  };
  const client = {
    personaId,
    fonteId: source.id,
    hubOrigin,
    hubClientId: sourceClientId,
    identityRevision: 1,
    verifiedAt: new Date(),
  };
  const credentials = {
    emailEnc: old.encrypt("fixture"),
    passwordEnc: old.encrypt("fixture"),
    clientTokenEnc: old.encrypt("fixture"),
  };
  const commit = (hubClientId = sourceClientId) =>
    f.repo.transaction(locks, (tx) =>
      tx.gestaoFonte!.commitRegistration({
        previewId,
        personaId,
        source,
        attempt,
        client: { ...client, hubClientId },
        credentials,
        now: new Date(),
      }),
    );
  await expect(commit(randomUUID())).rejects.toMatchObject({ code: "OPERATION_CONFLICT" });
  await f.repo.transaction(locks, async (tx) => {
    const store = tx.gestaoFonte!;
    expect(await store.peekPreviewSecrets(previewId, randomUUID())).toBeNull();
    expect(old.decrypt((await store.peekPreviewSecrets(previewId, personaId))!)).toBe(
      "source-private",
    );
    expect(await store.preview(previewId, personaId)).not.toHaveProperty("context.secretEnvelope");
  });
  const results = await Promise.allSettled([commit(), commit()]);
  expect(
    (await new PostgresSourceCredentials(f.db).find(personaId, source.credentialId))?.clientBinding,
  ).toEqual({ hubClientId: sourceClientId, identityRevision: 1 });
  expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
  await f.repo.transaction(locks, async (tx) => {
    const store = tx.gestaoFonte!;
    expect(await store.peekPreviewSecrets(previewId, personaId)).toBeNull();
    expect((await store.listAttempts(personaId, ownerId))[0]).toMatchObject({
      state: "committed",
      fonteId: source.id,
    });
    expect((await store.sourceClient(personaId, source.id))?.hubClientId).toBe(sourceClientId);
    expect((await tx.listSources(personaId)).filter((item) => item.id === source.id)).toHaveLength(
      1,
    );
  });
});
it("V23: apenas um vínculo ativo mesmo com revisões diferentes", async () => {
  const { repo, personaId } = await fixture();
  const hubClientId = randomUUID();
  const create = (version: number) =>
    repo.transaction({ personaIds: [personaId], tokenIds: [] }, (tx) =>
      tx.gestaoVinculos!.saveAccountLink({
        id: randomUUID(),
        personaId,
        hubOrigin: "https://hub.fixture.test",
        hubClientId,
        version,
      }),
    );
  const results = await Promise.allSettled([create(1), create(2)]);
  expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((item) => item.status === "rejected")).toMatchObject([
    { reason: { code: "OPERATION_CONFLICT" } },
  ]);
});

it("M04: cadastro real com transações curtas, retomada entre processos e confirmação concorrente", async () => {
  const { db, repo, personaId, ownerId } = await fixture();
  const hubOrigin = "https://hub.fixture.test",
    clientId = randomUUID(),
    agentId = randomUUID(),
    identityHash = hash();
  const locks = { personaIds: [personaId], tokenIds: [] };
  let checks = 0,
    active = true;
  let signal!: () => void;
  const ready = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const cadastro = () => {
    const store = createPostgresGestaoCadastroStore(repo);
    return new GestaoFonteCadastro({
      now: () => new Date(),
      crypto: old,
      hubOrigin,
      store,
      validateSession: async () => ({
        owner: { id: ownerId, hubOrigin, hubClientId: "gestao-owner" },
        accessToken: "fixture",
        expiresAt: new Date(Date.now() + 600000),
      }),
      loadPersona: (id) => repo.transaction(locks, (tx) => tx.findPersona(id)),
      listSources: (id) => repo.transaction(locks, (tx) => tx.listSources(id)),
      sourceClientId: async (id, sourceId) =>
        (await store.sourceClient(id, sourceId))?.hubClientId ?? null,
      accountRefResolve: {
        resolve: async (_session, accountRef) => ({ accountRef, clientId, active }),
      },
      sourceVerifier: {
        verify: async (input) => {
          checks++;
          expect(input.expectedClientId).toBe(clientId);
          // Both confirmations have finished all local reads before probing the lock.
          // An open DB transaction across the hub call would prevent entry here.
          if (checks === 3) await ready;
          else {
            const probe = await db.connect();
            try {
              await probe.query("BEGIN");
              await probe.query("SET LOCAL lock_timeout='2s'");
              await probe.query("SELECT id FROM persona WHERE id=$1 FOR UPDATE", [personaId]);
            } finally {
              await probe.query("ROLLBACK");
              probe.release();
            }
            if (checks === 4) signal();
          }
          return {
            database: "synthetic",
            dialect: "postgres",
            identityHash,
            verifiedAt: new Date().toISOString(),
            clientId,
            active: true,
          };
        },
      },
    });
  };
  const input = () =>
    sourceVerifySchema.parse({
      attemptId: randomUUID(),
      accountRef: "acct_filial_sul_opaque01",
      expectedClientId: clientId,
      agentId,
      name: "Teste",
      purpose: "Vendas",
      environment: "isolado",
      dialect: "postgres",
      email: "fixture@example.test",
      password: "private-sentinel",
      clientToken: "technical-sentinel",
      sessionKind: "responsible",
    });
  const first = input(),
    second = input();
  await Promise.all([
    cadastro().verify("owner", personaId, first),
    cadastro().verify("owner", personaId, first),
  ]);
  expect(checks).toBe(1);
  await cadastro().verify("owner", personaId, second);
  const firstView = await cadastro().readAttempt("owner", personaId, first.attemptId);
  const secondView = await cadastro().readAttempt("owner", personaId, second.attemptId);
  expect(firstView.preview).toBeDefined();
  expect(secondView.preview).toBeDefined();
  const confirm = (view: typeof firstView) =>
    cadastro().confirm("owner", personaId, {
      attemptId: view.attemptId,
      previewRef: view.preview!.previewRef,
      expectedRevision: view.preview!.revision,
      confirmed: true,
    });
  active = false;
  await expect(confirm(firstView)).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
  active = true;
  const results = await Promise.all([confirm(firstView), confirm(secondView)]);
  expect(results.map((row) => row.status).sort()).toEqual(["existing", "saved"]);
  expect(results[0]?.sourceId).toBe(results[1]?.sourceId);
  expect(checks).toBe(4);
  expect((await confirm(firstView)).sourceId).toBe(results[0]?.sourceId);
  expect(checks).toBe(4);
  const listed = await cadastro().listAttempts("owner", personaId);
  expect(listed).toHaveLength(2);
  expect(JSON.stringify(listed)).not.toMatch(/private-sentinel|technical-sentinel/);
  expect(
    (
      await db.query("SELECT id FROM fonte WHERE persona_id=$1 AND agent_id=$2", [
        personaId,
        agentId,
      ])
    ).rowCount,
  ).toBe(1);
});
