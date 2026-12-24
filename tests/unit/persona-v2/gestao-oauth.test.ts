import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GESTAO_OAUTH_SCOPE } from "../../../src/application/persona-v2/gestao-catalog.js";
import { parsePermissions } from "../../../src/domain/persona-v2/permissions-schema.js";
import { gestaoConsentSelectionSchema } from "../../../src/domain/persona-v2/gestao-persistence.js";
import { gestaoOauthFixture } from "../../helpers/gestao-oauth-fixture.js";

const emptyPermissions = {
  sourceIds: [],
  skills: [],
  externalOperationIds: [],
  administrative: [] as const,
};

describe("M06 OAuth de gestão", () => {
  it("emite titular sem persona, reduz consentimento e recusa refresh repetido", async () => {
    const f = await gestaoOauthFixture();
    const issued = await f.issue();
    const { code } = await f.flow(issued.bearer, {
      accountLinkIds: [],
      actions: ["listar_meus_agentes"],
      agentIds: [],
    });
    const tokens = await f.oauth.token({
      grant_type: "authorization_code",
      code,
      client_id: f.clientId,
      redirect_uri: f.redirectUri,
      resource: f.policy.resource,
      code_verifier: f.verifier,
    });
    expect(tokens.scope).toBe(GESTAO_OAUTH_SCOPE);
    const identity = await f.oauth.resolve(tokens.access_token);
    expect(identity.selection.actions).toEqual(["listar_meus_agentes"]);
    expect(identity.selection.agentIds).toEqual([]);
    const renewed = await f.oauth.token({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: f.clientId,
      resource: f.policy.resource,
    });
    expect((await f.oauth.resolve(renewed.access_token)).grantId).toBe(identity.grantId);
    await expect(
      f.oauth.token({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: f.clientId,
        resource: f.policy.resource,
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(f.oauth.resolve(tokens.access_token)).rejects.toMatchObject({
      authorizationReason: "grant_revoked",
    });
    await expect(f.oauth.resolve(renewed.access_token)).rejects.toMatchObject({
      authorizationReason: "grant_revoked",
    });
  });

  it("recusa callback, recurso, escopo e PKCE divergentes", async () => {
    const f = await gestaoOauthFixture();
    await expect(
      f.oauth.begin(f.authorization({ redirect_uri: "https://client.fixture.test/other" })),
    ).rejects.toMatchObject({ code: "invalid_client" });
    await expect(
      f.oauth.begin(f.authorization({ resource: `${f.origin}/mcp/chatgpt` })),
    ).rejects.toMatchObject({
      code: "invalid_target",
    });
    await expect(f.oauth.begin(f.authorization({ scope: "se7e:persona" }))).rejects.toMatchObject({
      code: "invalid_scope",
    });
    await expect(
      f.oauth.begin(f.authorization({ code_challenge_method: "plain" })),
    ).rejects.toMatchObject({ code: "invalid_request" });
    const issued = await f.issue();
    const { code } = await f.flow(issued.bearer);
    await expect(
      f.oauth.token({
        grant_type: "authorization_code",
        code,
        client_id: f.clientId,
        redirect_uri: f.redirectUri,
        resource: f.policy.resource,
        code_verifier: "x".repeat(43),
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("revoga só a conexão OAuth e recusa após perda de papel", async () => {
    const f = await gestaoOauthFixture();
    const issued = await f.issue();
    const first = await f.flow(issued.bearer);
    const second = await f.flow(issued.bearer);
    const a = await f.oauth.token({
      grant_type: "authorization_code",
      code: first.code,
      client_id: f.clientId,
      redirect_uri: f.redirectUri,
      resource: f.policy.resource,
      code_verifier: f.verifier,
    });
    const b = await f.oauth.token({
      grant_type: "authorization_code",
      code: second.code,
      client_id: f.clientId,
      redirect_uri: f.redirectUri,
      resource: f.policy.resource,
      code_verifier: f.verifier,
    });
    const resolved = await f.oauth.resolve(a.access_token);
    await f.oauth.revoke(resolved);
    await expect(f.oauth.resolve(a.access_token)).rejects.toMatchObject({
      authorizationReason: "grant_revoked",
    });
    expect((await f.oauth.resolve(b.access_token)).grantId).not.toBe(resolved.grantId);
    f.deactivate();
    await expect(f.oauth.resolve(b.access_token)).rejects.toMatchObject({
      authorizationReason: "authorization_changed",
    });
    await expect(f.tokens.resolveManual(issued.bearer)).rejects.toMatchObject({
      authorizationReason: "authorization_changed",
    });
  });

  it("omissão não herda poder e o leitor estrito da persona recusa campo de gestão", async () => {
    const f = await gestaoOauthFixture();
    const issued = await f.issue({ actions: [], agentIds: [] });
    const manual = await f.tokens.resolveManual(issued.bearer);
    expect(manual.selection.actions).toEqual([]);
    const omitted = gestaoConsentSelectionSchema.parse({
      accountLinkIds: [],
      actions: [],
      agentIds: [],
    });
    expect(omitted.entries).toHaveLength(0);
    expect(parsePermissions(emptyPermissions)).toEqual(emptyPermissions);
    expect(() => parsePermissions({ ...emptyPermissions, gestao: true })).toThrow();
    expect(() =>
      parsePermissions({ ...emptyPermissions, managementGrants: [{ id: "x" }] }),
    ).toThrow();
    const listed = await f.tokens.list(f.session);
    const edited = await f.tokens.change(f.session, {
      tokenId: issued.tokenId,
      expectedVersion: listed[0]!.authorizationVersion,
      name: "Token administrativo",
      expiresAt: new Date(f.now() + 86_400_000),
      actions: ["listar_solicitacoes_recebidas"],
    });
    expect(edited.bearer).toBeUndefined();
    const after = await f.tokens.list(f.session);
    expect(after[0]?.actions).toEqual(["listar_solicitacoes_recebidas"]);
    const { code } = await f.flow(issued.bearer);
    const tokens = await f.oauth.token({
      grant_type: "authorization_code",
      code,
      client_id: f.clientId,
      redirect_uri: f.redirectUri,
      resource: f.policy.resource,
      code_verifier: f.verifier,
    });
    await f.tokens.change(
      f.session,
      {
        tokenId: issued.tokenId,
        expectedVersion: after[0]!.authorizationVersion,
        name: "Token administrativo",
        expiresAt: new Date(f.now() + 86_400_000),
        actions: ["listar_meus_agentes"],
      },
      true,
    );
    await expect(f.oauth.resolve(tokens.access_token)).rejects.toMatchObject({
      authorizationReason: "authorization_changed",
    });
    expect(randomUUID()).toMatch(/^[0-9a-f-]{36}$/);
  });
});

it("rejeita consentimento pendente após edição do token originador", async () => {
  const f = await gestaoOauthFixture();
  const { bearer, tokenId } = await f.issue();
  const start = await f.oauth.begin(f.authorization());
  const review = await f.oauth.authenticate(start.id, start.nonce, start.csrf, bearer);
  await f.tokens.change(f.session, {
    tokenId,
    expectedVersion: 1,
    name: "reduzido",
    expiresAt: null,
    actions: [],
    agentIds: [],
  });
  await expect(
    f.oauth.consent(start.id, start.nonce, review.csrf, review.selection),
  ).rejects.toMatchObject({ code: "invalid_grant" });
});
