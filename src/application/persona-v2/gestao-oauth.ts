import type { CryptoPort } from "../../domain/ports/crypto.port.js";
import type { PersonaOAuthClient } from "../../domain/ports/persona-oauth.port.js";
import type {
  GestaoAuthorityPort,
  GestaoCredentialRepositoryPort,
  GestaoCredentialStore,
  GestaoVinculoCredentialStore,
} from "../../domain/ports/gestao-credential.port.js";
import { OAuthError } from "../../domain/errors/oauth-error.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  gestaoConsentSelectionV1Schema,
  parseGestaoConsentSelection,
  type GestaoConsentSelectionV1,
  type GestaoTokenGrant,
  type GestaoUserOauthRecord,
} from "../../domain/persona-v2/gestao-persistence.js";
import {
  gestaoOauthAuthHashSeed,
  gestaoOauthConteudoSchema,
  type GestaoOauthConteudo,
  type GestaoOauthIdentity,
} from "../../domain/persona-v2/gestao-oauth-record.js";
import { gestaoCeilingGrantId } from "../../domain/persona-v2/gestao-oauth-record.js";
import { GESTAO_ACTIONS, GESTAO_OAUTH_SCOPE } from "./gestao-catalog.js";
import { globalAction, globalActions } from "./gestao-global-admin.js";
import { directoryPreparation, validDirectoryActions } from "./gestao-directory-tools.js";
import {
  ownerClientActions,
  ownerClientPreparation,
  ownerClientsOnly,
  validOwnerClientActions,
} from "./gestao-owner-clients.js";

const MINUTE = 60_000;
const opaque = /^[A-Za-z0-9_-]{43}$/;
const allowedActions = new Set<string>(GESTAO_ACTIONS);
const ownerReads = new Set([
  ...globalActions,
  ...ownerClientActions.filter((name) => !ownerClientPreparation(name)),
  "listar_meus_agentes",
  "listar_solicitacoes_recebidas",
]);
const prepare = "preparar_decisao_de_acesso";
interface OwnerAuthority {
  readonly hubOrigin: string;
  readonly canPrepare: boolean;
  readonly canPrepareClients: boolean;
  verifyOwner(
    tokenId: string,
    version: number,
    userId: string,
    selection?: GestaoConsentSelectionV1,
  ): Promise<void>;
}
interface OwnerSession {
  userId: string;
  expiresAt: Date;
}
interface OwnerConnection {
  connectionId: string;
  tokenId: string;
  clientId: string;
  applicationAvailable: boolean;
  expiresAt: string;
  agentIds: readonly string[];
  actions: readonly string[];
}

export interface GestaoOAuthPolicy {
  issuer: string;
  resource: string;
  clients: Readonly<Record<string, readonly string[]>>;
}

export interface GestaoOAuthTokens {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
}

export interface GestaoOAuthIdentity {
  readonly userId: string;
  readonly hubOrigin: string;
  readonly hubUserId: string;
  readonly tokenId: string;
  readonly tokenVersion: number;
  readonly grantId: string;
  readonly admin: boolean;
  readonly selection: GestaoConsentSelectionV1;
}

type Unit = GestaoCredentialStore & { readonly vinculos: GestaoVinculoCredentialStore };
type LiveAccess = GestaoOAuthIdentity & { accessExpiresAt: Date };

const subset = (selected: GestaoConsentSelectionV1, ceiling: GestaoConsentSelectionV1): boolean =>
  selected.accountLinkIds.every((id) => ceiling.accountLinkIds.includes(id)) &&
  selected.actions.every((id) => ceiling.actions.includes(id)) &&
  selected.agentIds.every((id) => ceiling.agentIds.includes(id));

export class GestaoOAuth {
  constructor(
    private readonly repository: GestaoCredentialRepositoryPort,
    private readonly crypto: CryptoPort,
    private readonly client: PersonaOAuthClient,
    readonly policy: GestaoOAuthPolicy,
    private readonly challenge: (verifier: string) => string,
    private readonly authority: GestaoAuthorityPort | OwnerAuthority,
    private readonly now: () => number = Date.now,
  ) {}

  get ownerOnly(): boolean {
    return "verifyOwner" in this.authority;
  }

  private ownerAction(action: string): boolean {
    if (directoryPreparation(action))
      return "verifyOwner" in this.authority && this.authority.canPrepare;
    if (ownerReads.has(action)) return true;
    if (!("verifyOwner" in this.authority)) return false;
    if (ownerClientPreparation(action)) return this.authority.canPrepareClients;
    return action === prepare && this.authority.canPrepare;
  }

  private async role(userId: string, origin: string, hubUserId: string) {
    if ("current" in this.authority) return this.authority.current(userId, origin, hubUserId);
    // The Hub proof is checked outside transactions, and on every tool invocation.
    return { active: this.authority.hubOrigin === origin && userId === hubUserId, admin: false };
  }

  private async checkProof(
    identity: GestaoOauthIdentity | undefined,
    error: "access_denied" | "invalid_grant",
    selection?: GestaoConsentSelectionV1,
  ) {
    if (!("verifyOwner" in this.authority)) return;
    if (!identity) throw new OAuthError(error);
    try {
      await this.authority.verifyOwner(
        identity.tokenId,
        identity.tokenVersion,
        identity.userId,
        selection,
      );
    } catch (cause) {
      if (
        cause instanceof PersonaV2Error ||
        (cause instanceof GestaoFailure && cause.httpStatus === 403)
      )
        throw new OAuthError(error);
      throw cause;
    }
  }

  async begin(
    params: Record<string, string>,
  ): Promise<{ id: string; nonce: string; csrf: string; clientId: string }> {
    const binding = {
      clientId: params.client_id ?? "",
      redirectUri: params.redirect_uri ?? "",
      resource: params.resource ?? "",
      challenge: params.code_challenge ?? "",
    };
    if (!this.allowsApplication(binding)) {
      throw new OAuthError("invalid_client");
    }
    if (params.response_type !== "code") {
      throw new OAuthError("unsupported_response_type");
    }
    if (params.scope !== GESTAO_OAUTH_SCOPE) {
      throw new OAuthError("invalid_scope");
    }
    if (binding.resource !== this.policy.resource) {
      throw new OAuthError("invalid_target");
    }
    if (params.code_challenge_method !== "S256" || !opaque.test(binding.challenge)) {
      throw new OAuthError("invalid_request");
    }
    await this.client.validate(binding.clientId, binding.redirectUri);
    const id = this.crypto.randomToken(32);
    const nonce = this.crypto.randomToken(32);
    const csrf = this.crypto.randomToken(32);
    const conteudo = gestaoOauthConteudoSchema.parse({
      binding,
      nonceHash: this.crypto.sha256Hex(nonce),
      csrfHash: this.crypto.sha256Hex(csrf),
      ...(params.state !== undefined ? { state: params.state } : {}),
    });
    await this.repository.transaction({ userIds: [] }, (tx) =>
      tx.saveOauth({
        idHash: this.crypto.sha256Hex(id),
        userId: null,
        grantId: null,
        tipo: "transaction",
        expiresAt: new Date(this.now() + 15 * MINUTE),
        conteudo: JSON.stringify(conteudo),
      }),
    );
    return { id, nonce, csrf, clientId: binding.clientId };
  }

  async authenticate(
    id: string,
    nonce: string,
    csrf: string,
    bearer: string,
  ): Promise<{
    csrf: string;
    selection: GestaoConsentSelectionV1;
    identity: GestaoOauthIdentity;
    redirectUri: string;
    clientId: string;
  }> {
    const tokenHash = this.crypto.sha256Hex(bearer);
    const nextCsrf = this.crypto.randomToken(32);
    const candidate = this.ownerOnly
      ? await this.repository.transaction({ userIds: [] }, async (tx) => {
          await this.requireTransaction(tx, id, nonce, csrf);
          const token = await tx.tokenByHash(tokenHash);
          if (
            !token ||
            token.revokedAt ||
            !token.expiresAt ||
            token.expiresAt.getTime() <= this.now()
          )
            throw new OAuthError("access_denied");
          return {
            tokenId: token.id,
            tokenVersion: token.authorizationVersion,
            userId: token.userId,
          };
        })
      : undefined;
    await this.checkProof(candidate, "access_denied");
    return this.repository.transaction(
      { userIds: candidate ? [candidate.userId] : [] },
      async (tx) => {
        const row = await this.requireTransaction(tx, id, nonce, csrf);
        const authHash = this.crypto.sha256Hex(gestaoOauthAuthHashSeed(id));
        if (await tx.oauth(authHash)) {
          throw new OAuthError("invalid_request");
        }
        const token = await tx.tokenByHash(tokenHash);
        if (
          !token ||
          (candidate &&
            (candidate.tokenId !== token.id ||
              candidate.tokenVersion !== token.authorizationVersion ||
              candidate.userId !== token.userId)) ||
          token.revokedAt ||
          (token.expiresAt && token.expiresAt.getTime() <= this.now())
        ) {
          throw new OAuthError("access_denied");
        }
        const user = await tx.user(token.userId);
        if (!user) throw new OAuthError("access_denied");
        const role = await this.role(user.id, user.hubOrigin, user.hubUserId);
        if (!role.active) throw new OAuthError("access_denied");
        const ceiling = await this.requireCeiling(tx, token.id, token.authorizationVersion);
        const selection: GestaoConsentSelectionV1 = {
          accountLinkIds: [],
          actions: this.ownerOnly
            ? ceiling.payload.actions.filter((action) => this.ownerAction(action))
            : ceiling.payload.actions,
          agentIds: ceiling.payload.agentIds,
        };
        const identity: GestaoOAuthIdentity = {
          userId: user.id,
          hubOrigin: user.hubOrigin,
          hubUserId: user.hubUserId,
          tokenId: token.id,
          tokenVersion: token.authorizationVersion,
          grantId: ceiling.id,
          admin: role.admin,
          selection,
        };
        const conteudo = gestaoOauthConteudoSchema.parse({
          binding: gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo)).binding,
          identity: {
            userId: user.id,
            tokenId: token.id,
            tokenVersion: token.authorizationVersion,
          },
          selection,
          csrfHash: this.crypto.sha256Hex(nextCsrf),
          nonceHash: this.crypto.sha256Hex(nonce),
          ...(gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo)).state !== undefined
            ? { state: gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo)).state }
            : {}),
        });
        await tx.saveOauth({
          idHash: authHash,
          userId: user.id,
          grantId: null,
          tipo: "transaction",
          expiresAt: row.expiresAt,
          conteudo: JSON.stringify(conteudo),
        });
        return {
          csrf: nextCsrf,
          selection,
          identity,
          redirectUri: conteudo.binding.redirectUri,
          clientId: conteudo.binding.clientId,
        };
      },
    );
  }

  async consent(
    id: string,
    nonce: string,
    csrf: string,
    selected: GestaoConsentSelectionV1 | null,
  ): Promise<string> {
    const parsed = selected && gestaoConsentSelectionV1Schema.parse(selected);
    if (
      parsed &&
      this.ownerOnly &&
      (!parsed.actions.length ||
        (!parsed.agentIds.length && !ownerClientsOnly(parsed.actions)) ||
        parsed.actions.some((action) => !this.ownerAction(action)) ||
        (parsed.actions.some(globalAction) && !parsed.actions.every(globalAction)) ||
        !validOwnerClientActions(parsed.actions) ||
        !validDirectoryActions(parsed.actions) ||
        (parsed.actions.includes(prepare) &&
          !parsed.actions.includes("listar_solicitacoes_recebidas")) ||
        new Set(parsed.actions).size !== parsed.actions.length ||
        new Set(parsed.agentIds).size !== parsed.agentIds.length)
    )
      throw new OAuthError("access_denied");
    const candidate = this.ownerOnly
      ? await this.repository.transaction({ userIds: [] }, async (tx) => {
          await this.requireOpenTransaction(tx, id, nonce);
          const auth = await this.requireAuth(tx, id, nonce, csrf);
          const review = gestaoOauthConteudoSchema.parse(JSON.parse(auth.conteudo));
          if (parsed && (!review.selection || !subset(parsed, review.selection)))
            throw new OAuthError("access_denied");
          return review.identity;
        })
      : undefined;
    if (parsed) await this.checkProof(candidate, "invalid_grant", parsed);
    return this.repository.transaction(
      { userIds: candidate ? [candidate.userId] : [] },
      async (tx) => {
        const row = await this.requireOpenTransaction(tx, id, nonce);
        const auth = await this.requireAuth(tx, id, nonce, csrf);
        const conteudo = gestaoOauthConteudoSchema.parse(JSON.parse(auth.conteudo));
        if (!conteudo.identity || !conteudo.selection) {
          throw new OAuthError("invalid_request");
        }
        const token = await tx.token(conteudo.identity.tokenId);
        if (!token) {
          throw new OAuthError("invalid_grant");
        }
        if (token.userId !== conteudo.identity.userId) {
          throw new OAuthError("invalid_grant");
        }
        await this.requireLiveToken(tx, token.id, conteudo.identity.tokenVersion);
        const redirect = new URL(conteudo.binding.redirectUri);
        redirect.searchParams.set("iss", this.policy.issuer);
        if (conteudo.state !== undefined) {
          redirect.searchParams.set("state", conteudo.state);
        }
        if (parsed) {
          if (
            parsed.actions.some(
              (action) =>
                !allowedActions.has(action) && !(this.ownerOnly && this.ownerAction(action)),
            )
          ) {
            throw new OAuthError("access_denied");
          }
          if (!conteudo.selection || !subset(parsed, conteudo.selection)) {
            throw new OAuthError("access_denied");
          }
          const grantId = this.crypto.randomId();
          const expiresAt = Math.min(
            this.now() + 30 * 86_400_000,
            token.expiresAt?.getTime() ?? Infinity,
          );
          await tx.vinculos.saveGrant({
            id: grantId,
            profile: "gestao",
            originatorKind: "gestao_token",
            originatorId: token.id,
            originatorVersion: token.authorizationVersion,
            personaId: null,
            userId: token.userId,
            accountLinkId: null,
            payload: {
              profile: "gestao",
              originatorKind: "gestao_token",
              originatorId: token.id,
              originatorVersion: token.authorizationVersion,
              actions: parsed.actions,
              agentIds: parsed.agentIds,
              expiresAt: new Date(expiresAt).toISOString(),
            },
            expiresAt: new Date(expiresAt),
          });
          await tx.vinculos.saveConsent({
            id: this.crypto.randomId(),
            profile: "gestao",
            originatorKind: "gestao_token",
            originatorId: token.id,
            originatorVersion: token.authorizationVersion,
            selection: parseGestaoConsentSelection(parsed),
            expiresAt: new Date(expiresAt),
          });
          if (this.ownerOnly)
            await tx.recordAudit({
              userId: token.userId,
              evento: "gestao.oauth.consented",
              origem: "oauth",
              sucesso: true,
            });
          const code = this.crypto.randomToken(32);
          await tx.saveOauth({
            idHash: this.crypto.sha256Hex(code),
            userId: token.userId,
            grantId,
            tipo: "code",
            expiresAt: new Date(Math.min(this.now() + MINUTE, expiresAt)),
            conteudo: JSON.stringify(
              gestaoOauthConteudoSchema.parse({
                binding: conteudo.binding,
                identity: { ...conteudo.identity, grantId },
                selection: parsed,
              }),
            ),
          });
          redirect.searchParams.set("code", code);
        } else {
          redirect.searchParams.set("error", "access_denied");
        }
        if (
          !(await tx.consumeOauth(row.idHash, new Date(this.now()))) ||
          !(await tx.consumeOauth(auth.idHash, new Date(this.now())))
        )
          throw new OAuthError("invalid_request");
        void nonce;
        return redirect.href;
      },
    );
  }

  async token(params: Record<string, string>): Promise<GestaoOAuthTokens> {
    const codeFlow = params.grant_type === "authorization_code";
    if (!codeFlow && params.grant_type !== "refresh_token") {
      throw new OAuthError("unsupported_grant_type");
    }
    const raw = codeFlow ? params.code : params.refresh_token;
    if (!raw || !opaque.test(raw)) {
      throw new OAuthError("invalid_grant");
    }
    const existing = await this.repository.transaction({ userIds: [] }, (tx) =>
      tx.oauth(this.crypto.sha256Hex(raw)),
    );
    if (!existing) {
      throw new OAuthError("invalid_grant");
    }
    if (existing.tipo !== (codeFlow ? "code" : "refresh_token") || !existing.grantId) {
      throw new OAuthError("invalid_grant");
    }
    const conteudo = gestaoOauthConteudoSchema.parse(JSON.parse(existing.conteudo));
    this.assertBinding(conteudo);
    if (
      params.client_id !== conteudo.binding.clientId ||
      params.resource !== this.policy.resource ||
      (params.scope !== undefined && params.scope !== GESTAO_OAUTH_SCOPE) ||
      (codeFlow &&
        (params.redirect_uri !== conteudo.binding.redirectUri ||
          !/^[A-Za-z0-9._~-]{43,128}$/.test(params.code_verifier ?? "") ||
          this.challenge(params.code_verifier!) !== conteudo.binding.challenge))
    ) {
      throw new OAuthError("invalid_grant");
    }
    await this.client.validate(conteudo.binding.clientId, conteudo.binding.redirectUri);
    if (
      conteudo.identity?.userId !== existing.userId ||
      conteudo.identity?.grantId !== existing.grantId
    )
      throw new OAuthError("invalid_grant");
    if (!existing.consumedAt)
      await this.checkProof(conteudo.identity, "invalid_grant", conteudo.selection);
    const result = await this.repository.transaction(
      { userIds: existing.userId ? [existing.userId] : [] },
      async (tx) => {
        const row = await tx.oauth(existing.idHash);
        if (!row?.grantId || !row.userId) throw new OAuthError("invalid_grant");
        if (row.consumedAt) {
          await tx.vinculos.revokeGrant(row.grantId, new Date(this.now()));
          return null;
        }
        if (row.expiresAt.getTime() <= this.now()) {
          throw new OAuthError("invalid_grant");
        }
        const payload = gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo));
        if (payload.identity?.grantId !== row.grantId || payload.identity.userId !== row.userId)
          throw new OAuthError("invalid_grant");
        try {
          await this.requireLiveGrant(tx, {
            ...payload.identity,
            grantId: payload.identity.grantId,
          });
        } catch (error) {
          if (error instanceof PersonaV2Error) throw new OAuthError("invalid_grant");
          throw error;
        }
        const tokens = await this.issueTokens(tx, row, payload);
        if (!(await tx.consumeOauth(row.idHash, new Date(this.now()))))
          throw new OAuthError("invalid_grant");
        return tokens;
      },
    );
    if (!result) throw new OAuthError("invalid_grant");
    return result;
  }

  async resolve(bearer: string): Promise<LiveAccess> {
    if (!opaque.test(bearer)) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão OAuth inválida ou expirada.", {
        authorizationReason: "identity_invalid",
      });
    }
    return this.resolveAccess(this.crypto.sha256Hex(bearer));
  }

  /** Internal lookup from an authenticated, encrypted owner ticket only. */
  async resolveReview(accessHash: string, grantId: string): Promise<LiveAccess> {
    const identity = await this.resolveAccess(accessHash);
    if (
      identity.grantId !== grantId ||
      !identity.selection.actions.some(
        (action) =>
          (ownerClientPreparation(action) ||
            directoryPreparation(action) ||
            [prepare, "preparar_status_usuario", "preparar_desativacao_agente"].includes(action)) &&
          this.ownerAction(action),
      )
    )
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Revisão indisponível.");
    return identity;
  }

  private async resolveAccess(accessHash: string): Promise<LiveAccess> {
    return this.repository.transaction({ userIds: [] }, async (tx) => {
      const row = await tx.oauth(accessHash);
      if (!row) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão OAuth inválida ou expirada.", {
          authorizationReason: "identity_invalid",
        });
      }
      if (row.tipo !== "access_token" || !row.grantId || row.consumedAt) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão OAuth inválida ou expirada.", {
          authorizationReason: "identity_invalid",
        });
      }
      if (row.expiresAt.getTime() <= this.now()) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão OAuth inválida ou expirada.", {
          authorizationReason: "access_expired",
        });
      }
      const conteudo = gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo));
      try {
        this.assertBinding(conteudo);
      } catch {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Cliente OAuth indisponível.", {
          authorizationReason: "oauth_client_unavailable",
        });
      }
      if (
        conteudo.identity?.grantId !== row.grantId ||
        conteudo.identity.userId !== row.userId ||
        !conteudo.selection
      ) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão OAuth indisponível.", {
          authorizationReason: "identity_invalid",
        });
      }
      const grant = await this.requireLiveGrant(tx, {
        ...conteudo.identity,
        grantId: conteudo.identity.grantId,
      });
      const user = await tx.user(conteudo.identity.userId);
      if (!user) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Titular de gestão indisponível.", {
          authorizationReason: "identity_invalid",
        });
      }
      const role = await this.role(user.id, user.hubOrigin, user.hubUserId);
      if (!role.active) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Papel de gestão indisponível.", {
          authorizationReason: "authorization_changed",
        });
      }
      return {
        accessExpiresAt: row.expiresAt,
        userId: user.id,
        hubOrigin: user.hubOrigin,
        hubUserId: user.hubUserId,
        tokenId: conteudo.identity.tokenId,
        tokenVersion: conteudo.identity.tokenVersion,
        grantId: grant.id,
        admin: role.admin,
        selection: conteudo.selection,
      };
    });
  }

  async revoke(identity: GestaoOAuthIdentity): Promise<{
    status: "revoked";
    connectionId: string;
    revokedAt: string;
    terminal: true;
    otherConnectionsRevoked: false;
  }> {
    const revokedAt = new Date(this.now());
    await this.repository.transaction({ userIds: [identity.userId] }, async (tx) => {
      await this.requireLiveGrant(tx, {
        userId: identity.userId,
        tokenId: identity.tokenId,
        tokenVersion: identity.tokenVersion,
        grantId: identity.grantId,
      });
      await tx.vinculos.revokeGrant(identity.grantId, revokedAt);
      await tx.recordAudit({
        userId: identity.userId,
        evento: "gestao.oauth.revoked",
        origem: "oauth",
        sucesso: true,
      });
    });
    return {
      status: "revoked",
      connectionId: identity.grantId,
      revokedAt: revokedAt.toISOString(),
      terminal: true,
      otherConnectionsRevoked: false,
    };
  }

  async revokeToken(params: Record<string, string>): Promise<void> {
    const row = opaque.test(params.token ?? "")
      ? await this.repository.transaction({ userIds: [] }, (tx) =>
          tx.oauth(this.crypto.sha256Hex(params.token!)),
        )
      : null;
    if (!row?.grantId || !["access_token", "refresh_token"].includes(row.tipo)) {
      return;
    }
    const conteudo = gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo));
    if (params.client_id !== conteudo.binding.clientId) {
      throw new OAuthError("invalid_client");
    }
    this.assertBinding(conteudo);
    await this.client.validate(conteudo.binding.clientId, conteudo.binding.redirectUri);
    if (row.userId) {
      const userId = row.userId;
      await this.repository.transaction({ userIds: [userId] }, async (tx) => {
        const grant = await tx.vinculos.grant(row.grantId!);
        if (!grant || grant.revokedAt || grant.userId !== userId || grant.payload.ownerRead) return;
        await tx.vinculos.revokeGrant(grant.id, new Date(this.now()));
        await tx.recordAudit({
          userId,
          evento: "gestao.oauth.revoked",
          origem: "oauth",
          sucesso: true,
        });
      });
    }
  }

  async connections(actor: OwnerSession, revokeId?: string): Promise<OwnerConnection[]> {
    const denied = () => new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão indisponível.");
    if (!("verifyOwner" in this.authority)) throw denied();
    const origin = this.authority.hubOrigin;
    return this.repository.transaction({ userIds: [actor.userId] }, async (tx) => {
      if (actor.expiresAt.getTime() <= this.now()) throw denied();
      const user = await tx.userByHub(origin, actor.userId);
      if (!user && !revokeId) return [];
      if (user?.id !== actor.userId) throw denied();
      const result: OwnerConnection[] = [];
      for (const row of await tx.currentRefreshes(user.id, new Date(this.now()))) {
        if (!row.grantId || row.userId !== user.id || (revokeId && row.grantId !== revokeId))
          continue;
        const { identity, selection, binding } = gestaoOauthConteudoSchema.parse(
          JSON.parse(row.conteudo),
        );
        if (
          !identity ||
          !selection ||
          identity.userId !== user.id ||
          identity.grantId !== row.grantId ||
          binding.resource !== this.policy.resource
        )
          continue;
        const grant = await tx.vinculos.grant(row.grantId);
        if (
          !grant ||
          grant.revokedAt ||
          grant.userId !== user.id ||
          grant.payload.ownerRead ||
          grant.originatorId !== identity.tokenId ||
          grant.originatorVersion !== identity.tokenVersion ||
          grant.profile !== "gestao"
        )
          continue;
        result.push({
          connectionId: row.grantId,
          tokenId: identity.tokenId,
          clientId: binding.clientId,
          applicationAvailable: this.allowsApplication(binding),
          expiresAt: row.expiresAt.toISOString(),
          actions: selection.actions,
          agentIds: selection.agentIds,
        });
      }
      if (actor.expiresAt.getTime() <= this.now()) throw denied();
      if (revokeId) {
        if (result.length !== 1) throw denied();
        await tx.vinculos.revokeGrant(revokeId, new Date(this.now()));
        await tx.recordAudit({
          userId: user.id,
          evento: "gestao.oauth.revoked",
          origem: "admin",
          sucesso: true,
        });
        return [];
      }
      return result;
    });
  }

  private allowsApplication(binding: GestaoOauthConteudo["binding"]): boolean {
    return (
      Object.hasOwn(this.policy.clients, binding.clientId) &&
      this.policy.clients[binding.clientId]!.includes(binding.redirectUri)
    );
  }

  private assertBinding(conteudo: GestaoOauthConteudo): void {
    if (
      conteudo.binding.resource !== this.policy.resource ||
      !this.allowsApplication(conteudo.binding)
    ) {
      throw new OAuthError("invalid_client");
    }
  }

  private async requireOpenTransaction(
    tx: Unit,
    id: string,
    nonce: string,
  ): Promise<GestaoUserOauthRecord> {
    const row = await tx.oauth(this.crypto.sha256Hex(id));
    if (!row) {
      throw new OAuthError("invalid_request");
    }
    if (row.tipo !== "transaction" || row.consumedAt || row.expiresAt.getTime() <= this.now()) {
      throw new OAuthError("invalid_request");
    }
    if (!opaque.test(nonce)) {
      throw new OAuthError("invalid_request");
    }
    const conteudo = gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo));
    if (conteudo.nonceHash !== this.crypto.sha256Hex(nonce)) {
      throw new OAuthError("invalid_request");
    }
    this.assertBinding(conteudo);
    return row;
  }

  private async requireTransaction(
    tx: Unit,
    id: string,
    nonce: string,
    csrf: string,
  ): Promise<GestaoUserOauthRecord> {
    if (!opaque.test(csrf)) {
      throw new OAuthError("invalid_request");
    }
    const row = await this.requireOpenTransaction(tx, id, nonce);
    const conteudo = gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo));
    if (conteudo.csrfHash !== this.crypto.sha256Hex(csrf)) {
      throw new OAuthError("invalid_request");
    }
    return row;
  }

  private async requireAuth(
    tx: Unit,
    id: string,
    nonce: string,
    csrf: string,
  ): Promise<GestaoUserOauthRecord> {
    const row = await tx.oauth(this.crypto.sha256Hex(gestaoOauthAuthHashSeed(id)));
    if (!row) {
      throw new OAuthError("invalid_request");
    }
    if (row.tipo !== "transaction" || row.consumedAt) {
      throw new OAuthError("invalid_request");
    }
    const conteudo = gestaoOauthConteudoSchema.parse(JSON.parse(row.conteudo));
    if (
      conteudo.nonceHash !== this.crypto.sha256Hex(nonce) ||
      conteudo.csrfHash !== this.crypto.sha256Hex(csrf)
    ) {
      throw new OAuthError("invalid_request");
    }
    return row;
  }

  private async requireCeiling(
    tx: Unit,
    tokenId: string,
    version: number,
  ): Promise<GestaoTokenGrant> {
    if ("verifyOwner" in this.authority) {
      const candidates = (
        await tx.vinculos.grantsForOriginator("gestao_token", tokenId, version)
      ).filter((row) => row.payload.ownerRead);
      const grant = candidates[0];
      const binding = grant?.payload.ownerRead;
      if (
        candidates.length !== 1 ||
        !grant ||
        !binding ||
        grant.revokedAt ||
        grant.profile !== "gestao" ||
        grant.originatorKind !== "gestao_token" ||
        grant.originatorId !== tokenId ||
        grant.originatorVersion !== version ||
        !grant.expiresAt ||
        grant.expiresAt.getTime() <= this.now() ||
        grant.userId !== binding.hubUserId ||
        binding.hubOrigin !== this.authority.hubOrigin ||
        binding.mcpOrigin !== new URL(this.policy.issuer).origin
      )
        throw new OAuthError("invalid_grant");
      return grant;
    }
    const grant = await tx.vinculos.grant(gestaoCeilingGrantId(tokenId, version));
    if (!grant || grant.revokedAt) {
      throw new OAuthError("invalid_grant");
    }
    return grant;
  }

  private async requireLiveToken(tx: Unit, tokenId: string, tokenVersion: number): Promise<void> {
    const token = await tx.token(tokenId);
    if (
      !token ||
      token.revokedAt ||
      (token.expiresAt && token.expiresAt.getTime() <= this.now()) ||
      token.authorizationVersion !== tokenVersion
    ) {
      throw new OAuthError("invalid_grant");
    }
    const user = await tx.user(token.userId);
    if (!user) throw new OAuthError("invalid_grant");
    const role = await this.role(user.id, user.hubOrigin, user.hubUserId);
    if (!role.active) throw new OAuthError("invalid_grant");
    await this.requireCeiling(tx, token.id, token.authorizationVersion);
  }

  private async requireLiveGrant(
    tx: Unit,
    identity: Pick<GestaoOauthIdentity, "userId" | "tokenId" | "tokenVersion"> & {
      grantId: string;
    },
  ): Promise<GestaoTokenGrant> {
    const token = await tx.token(identity.tokenId);
    if (!token) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão indisponível.", {
        authorizationReason: "identity_invalid",
      });
    }
    if (
      token.userId !== identity.userId ||
      token.revokedAt ||
      (token.expiresAt && token.expiresAt.getTime() <= this.now())
    ) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão indisponível.", {
        authorizationReason: token?.revokedAt ? "token_revoked" : "identity_invalid",
      });
    }
    if (token.authorizationVersion !== identity.tokenVersion) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Autorização de gestão alterada.", {
        authorizationReason: "authorization_changed",
      });
    }
    const grant = await tx.vinculos.grant(identity.grantId);
    if (
      !grant ||
      grant.revokedAt ||
      grant.payload.ownerRead ||
      grant.userId !== identity.userId ||
      grant.originatorId !== token.id ||
      grant.originatorVersion !== identity.tokenVersion ||
      grant.originatorKind !== "gestao_token" ||
      grant.profile !== "gestao"
    ) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão OAuth indisponível.", {
        authorizationReason: "grant_revoked",
      });
    }
    if (grant.expiresAt && grant.expiresAt.getTime() <= this.now()) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão OAuth expirada.", {
        authorizationReason: "grant_expired",
      });
    }
    const user = await tx.user(identity.userId);
    if (!user) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Titular de gestão indisponível.", {
        authorizationReason: "identity_invalid",
      });
    }
    const role = await this.role(user.id, user.hubOrigin, user.hubUserId);
    if (!role.active) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Papel de gestão indisponível.", {
        authorizationReason: "authorization_changed",
      });
    }
    return grant;
  }

  private async issueTokens(
    tx: Unit,
    record: GestaoUserOauthRecord,
    conteudo: GestaoOauthConteudo,
  ): Promise<GestaoOAuthTokens> {
    const identity = conteudo.identity;
    if (!identity?.grantId || !conteudo.selection) {
      throw new OAuthError("invalid_grant");
    }
    const grant = await this.requireLiveGrant(tx, {
      ...identity,
      grantId: identity.grantId,
    });
    const access = this.crypto.randomToken(32);
    const refresh = this.crypto.randomToken(32);
    const expiresAt = Math.min(this.now() + 15 * MINUTE, grant.expiresAt?.getTime() ?? Infinity);
    const accessConteudo = gestaoOauthConteudoSchema.parse({
      binding: conteudo.binding,
      identity,
      selection: conteudo.selection,
    });
    await tx.saveOauth({
      idHash: this.crypto.sha256Hex(access),
      userId: record.userId,
      grantId: identity.grantId,
      tipo: "access_token",
      expiresAt: new Date(expiresAt),
      conteudo: JSON.stringify(accessConteudo),
    });
    await tx.saveOauth({
      idHash: this.crypto.sha256Hex(refresh),
      userId: record.userId,
      grantId: identity.grantId,
      tipo: "refresh_token",
      expiresAt: grant.expiresAt ?? new Date(expiresAt),
      conteudo: JSON.stringify(accessConteudo),
    });
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: Math.max(0, Math.floor((expiresAt - this.now()) / 1000)),
      scope: GESTAO_OAUTH_SCOPE,
    };
  }
}
