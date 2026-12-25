import {
  globalActions,
  globalAction,
  globalCounters,
  globalAgent,
  globalChange,
  legacyGlobalChange,
  adminImpact,
  type AdminQuery,
  type GlobalChange,
} from "./gestao-global-admin.js";
import {
  DirectoryPermissions,
  type DirectoryPermission,
  directoryAction,
  directoryPreparation,
  directoryResult,
  inspectDirectoryTool,
  parseDirectoryChange,
  validDirectoryActions,
} from "./gestao-directory-tools.js";
import { z } from "zod";
import {
  checkClientPage,
  clientPageResult,
  ownerClientAction,
  ownerClientActions,
  ownerClientsOnly,
  ownerClientChange,
  ownerClientPreparation,
  ownerClientQuery,
  parseOwnerClientChange,
  validOwnerClientActions,
  type ClientQuery,
  type OwnerClientChange,
} from "./gestao-owner-clients.js";
import type { CryptoPort } from "../../domain/ports/crypto.port.js";
import type { GestaoUserToken } from "../../domain/persona-v2/gestao-persistence.js";
import type {
  GestaoVinculoCredentialStore,
  GestaoCredentialRepositoryPort,
} from "../../domain/ports/gestao-credential.port.js";
import { pareceSegredoEmTexto } from "../../domain/entities/parece-segredo.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import { opaqueAccountRef } from "./gestao/grant-proof.js";
import type { H03IssueReceiptV1 } from "./gestao/h03-contract.js";
import type { GestaoOAuth, GestaoOAuthIdentity } from "./gestao-oauth.js";

const preparation = "preparar_decisao_de_acesso";
const inbox = "listar_solicitacoes_recebidas";
const reviewInput = z.strictObject({ requestId: z.uuid(), expectedRevision: z.int().positive() });
const reviewConnection = z.strictObject({
  grantId: z.uuid(),
  accessHash: z.string().regex(/^[a-f0-9]{64}$/),
});
const reviewPayload = reviewInput.extend({
  kind: z.literal("owner-inbox-review-v1"),
  userId: z.uuid(),
  tokenId: z.uuid(),
  version: z.int().positive(),
  grantId: z.uuid(),
  roundId: z.uuid(),
  agentId: z.uuid(),
  until: z.int().positive(),
  oauth: reviewConnection.optional(),
});
const adminTicket = z.strictObject({
  kind: z.literal("admin-preview-v1"),
  userId: z.uuid(),
  tokenId: z.uuid(),
  version: z.int().positive(),
  grantId: z.uuid(),
  change: globalChange,
  hash: z.string().length(64),
  until: z.int().positive(),
  oauth: reviewConnection.optional(),
});
const clientTicket = adminTicket.extend({
  kind: z.literal("owner-client-preview-v1"),
  change: ownerClientChange,
});
type OwnerGrantAction =
  "consultar" | "preparar_decisao" | "consultar_clientes" | "consultar_vinculos";
function grantActions(selected: readonly string[]): OwnerGrantAction[] {
  const names: OwnerGrantAction[] = ["consultar"];
  if (selected.includes(preparation)) names.push("preparar_decisao");
  if (selected.includes("listar_meus_clientes") || selected.includes("consultar_meu_cliente"))
    names.push("consultar_clientes");
  if (selected.includes("listar_clientes_do_agente")) names.push("consultar_vinculos");
  return names;
}
interface OwnerReference {
  tokenId: string;
  version: number;
  userId: string;
  oauth?: z.infer<typeof reviewConnection> | undefined;
}
type OAuthResolver = Pick<GestaoOAuth, "resolve" | "resolveReview">;
const actions = z
  .array(
    z.enum(["listar_meus_agentes", inbox, preparation, ...ownerClientActions, ...globalActions]),
  )
  .min(1)
  .max(globalActions.length)
  .refine(validOwnerClientActions)
  .refine(validDirectoryActions)
  .refine((a) => !a.some(globalAction) || a.every(globalAction))
  .refine((a) => !a.includes(preparation) || a.includes(inbox))
  .refine((a) => new Set(a).size === a.length);
const agents = z
  .array(z.uuid())
  .max(100)
  .refine((a) => new Set(a).size === a.length);
const validScope = (scope: { actions: readonly string[]; agentIds: readonly string[] }) =>
  scope.agentIds.length > 0 || ownerClientsOnly(scope.actions);
export const ownerReadIssue = z
  .strictObject({
    attemptId: z.uuid(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((value) => !pareceSegredoEmTexto(value)),
    actions,
    agentIds: agents,
    expiresAt: z.iso.datetime(),
  })
  .refine(validScope);
const reduction = z
  .strictObject({
    expectedVersion: z.int().positive(),
    actions,
    agentIds: agents,
  })
  .refine(validScope);
const page = z.strictObject({
  offset: z.int().min(0).max(100000).default(0),
  limit: z.int().min(1).max(100).default(25),
});
interface OwnerGrantContext extends H03IssueReceiptV1 {
  personaId: null;
}
export interface OwnerReadHub {
  issue(
    access: string,
    clientId: null,
    intent: {
      attemptId: string;
      profile: "owner" | "admin";
      personaId: null;
      actions: OwnerGrantAction[];
      agentIds: string[];
      expiresAt: string;
      bindingRevision: 1;
    },
  ): Promise<H03IssueReceiptV1>;
  revoke(access: string, profile: "owner", grantId: string): Promise<void>;
  agents(
    context: OwnerGrantContext,
    offset: number,
    limit: number,
  ): Promise<readonly { agentId: string; name: string }[]>;
  requests(
    context: OwnerGrantContext,
    offset: number,
    limit: number,
  ): Promise<readonly { agentId: string; requestId: string; estado: string }[]>;
  admin?(context: OwnerGrantContext, query: AdminQuery): Promise<unknown>;
  ownerClients?(context: OwnerGrantContext, query: ClientQuery): Promise<unknown>;
  review?(
    context: OwnerGrantContext,
    requestId: string,
  ): Promise<{
    requestId: string;
    revision: number;
    roundId: string;
    agentId: string;
    estado: "pending";
    reviewAllowed: true;
  }>;
}
const denied = () =>
  new PersonaV2Error("AUTHORIZATION_DENIED", "Conexão administrativa indisponível.");
interface Actor {
  admin?: boolean;
  userId: string;
  expiresAt: Date;
}
interface OwnerReadSummary {
  directoryUntil?: string | null;
  authorizationVersion: number;
  tokenId: string;
  name: string;
  expiresAt: string;
  revokedAt: string | null;
  actions: readonly string[];
  agentIds: readonly string[];
}
interface ReadProjection {
  selection: { actions: readonly string[] };
  result:
    | { url: string; expiresAt: string }
    | { review: string; expiresAt: string; instructions: string }
    | { items: z.infer<typeof globalAgent>[] }
    | z.infer<typeof globalCounters>
    | ReturnType<typeof clientPageResult>
    | Awaited<ReturnType<typeof directoryResult>>
    | {
        items: Awaited<ReturnType<OwnerReadHub["agents"] | OwnerReadHub["requests"]>>;
        offset: number;
        limit: number;
        nextOffset: number | null;
      }
    | undefined;
}
export class OwnerReadTokens {
  private readonly directory: DirectoryPermissions;
  constructor(
    private readonly repo: GestaoCredentialRepositoryPort,
    private readonly crypto: CryptoPort,
    private readonly hub: OwnerReadHub,
    private readonly hubOrigin: string,
    private readonly mcpOrigin: string,
    private readonly now: () => Date,
    private readonly enablePreparation = false,
  ) {
    this.directory = new DirectoryPermissions(now);
  }

  async setDirectory(
    actor: Actor,
    tokenId: string,
    version: number,
    consent?: Pick<DirectoryPermission, "sessionId" | "validate" | "read">,
  ): Promise<string | null> {
    if (!actor.admin || actor.expiresAt <= this.now()) throw denied();
    const ref = { tokenId, userId: actor.userId, version };
    const scope = await this.load(ref);
    if (!scope.actions.some(directoryAction)) throw denied();
    if (!consent) {
      this.directory.disable(tokenId);
      return null;
    }
    await this.checkGlobal(scope.context);
    await consent.validate();
    if ((await this.load(ref)).context.grantId !== scope.context.grantId) throw denied();
    const until = Math.min(
      scope.expiresAt.getTime(),
      actor.expiresAt.getTime(),
      this.now().getTime() + 900_000,
    );
    this.directory.enable({ ...ref, ...consent, id: this.crypto.randomId(), until });
    return new Date(until).toISOString();
  }

  get canPrepare(): boolean {
    return this.enablePreparation && !!this.hub.review;
  }
  get canPrepareClients(): boolean {
    return this.enablePreparation && !!this.hub.ownerClients;
  }

  async issue(
    actor: Actor,
    access: string,
    raw: unknown,
  ): Promise<{ tokenId: string; bearer: string }> {
    const body = ownerReadIssue.parse(raw);
    const global = body.actions.some(globalAction);
    if (global && (!actor.admin || !this.hub.admin)) throw denied();
    if (body.actions.some(directoryPreparation) && !this.enablePreparation) throw denied();
    if (body.actions.includes(preparation) && !this.canPrepare) throw denied();
    if (
      (body.actions.some(ownerClientAction) && !this.hub.ownerClients) ||
      (body.actions.some(ownerClientPreparation) && !this.canPrepareClients)
    )
      throw denied();
    const requested = grantActions(body.actions);
    const expiresAt = new Date(body.expiresAt);
    if (expiresAt <= this.now() || actor.expiresAt <= this.now()) throw denied();
    const receipt = await this.hub.issue(access, null, {
      attemptId: body.attemptId,
      profile: global ? "admin" : "owner",
      personaId: null,
      actions: requested,
      agentIds: body.agentIds,
      expiresAt: body.expiresAt,
      bindingRevision: 1,
    });
    try {
      const grant = receipt.grant;
      if (
        grant.accountRef !== opaqueAccountRef("user", actor.userId) ||
        grant.clientId !== null ||
        grant.actions.length !== requested.length ||
        !requested.every((action) => grant.actions.includes(action)) ||
        !grant.expiresAt ||
        Date.parse(grant.expiresAt) !== expiresAt.getTime() ||
        grant.agentIds.length !== body.agentIds.length ||
        !body.agentIds.every((id) => grant.agentIds.includes(id))
      )
        throw denied();
      if (global) await this.checkGlobal({ ...receipt, personaId: null });
      const tokenId = this.crypto.randomId();
      const bearer = this.crypto.randomToken(32);
      await this.repo.transaction({ userIds: [actor.userId] }, async (tx) => {
        const user = await tx.saveUser({
          id: actor.userId,
          hubUserId: actor.userId,
          hubOrigin: this.hubOrigin,
        });
        if (user.id !== actor.userId) throw denied();
        const token = await tx.issueToken({
          id: tokenId,
          userId: user.id,
          name: body.name,
          expiresAt,
          tokenHash: this.crypto.sha256Hex(bearer),
        });
        const origin = {
          profile: "gestao" as const,
          originatorKind: "gestao_token" as const,
          originatorId: token.id,
          originatorVersion: token.authorizationVersion,
        };
        await tx.vinculos.saveGrant({
          ...origin,
          id: receipt.grantId,
          personaId: null,
          userId: user.id,
          accountLinkId: null,
          expiresAt,
          payload: {
            ...origin,
            actions: body.actions,
            agentIds: body.agentIds,
            expiresAt: expiresAt.toISOString(),
            ownerRead: {
              hubOrigin: this.hubOrigin,
              mcpOrigin: this.mcpOrigin,
              hubUserId: user.hubUserId,
              grantId: receipt.grantId,
              proof: receipt.proof,
            },
          },
        });
        if (actor.expiresAt <= this.now() || expiresAt <= this.now()) throw denied();
      });
      return { tokenId, bearer };
    } catch (error) {
      await this.hub.revoke(access, "owner", receipt.grantId);
      throw error;
    }
  }

  // Version 1 used the Hub grant ID as its primary key. Subsequent immutable
  // snapshots get local IDs but retain the original proof and remote revocation.
  private async snapshot(store: GestaoVinculoCredentialStore, token: GestaoUserToken) {
    const version = token.authorizationVersion - (token.revokedAt ? 1 : 0);
    const rows = (await store.grantsForOriginator("gestao_token", token.id, version)).filter(
      (entry) => entry.payload.ownerRead,
    );
    const row = rows[0];
    const binding = row?.payload.ownerRead;
    if (
      !row ||
      rows.length !== 1 ||
      !binding ||
      !token.expiresAt ||
      row.profile !== "gestao" ||
      row.userId !== token.userId ||
      row.payload.originatorId !== token.id ||
      row.payload.originatorVersion !== version ||
      row.payload.profile !== "gestao" ||
      row.payload.originatorKind !== "gestao_token" ||
      row.expiresAt?.getTime() !== token.expiresAt.getTime() ||
      row.payload.expiresAt !== token.expiresAt.toISOString() ||
      binding.hubOrigin !== this.hubOrigin ||
      binding.mcpOrigin !== this.mcpOrigin ||
      binding.hubUserId !== token.userId
    )
      return null;
    const original = version === 1 ? row : await store.grant(binding.grantId);
    if (
      original?.id !== binding.grantId ||
      original.originatorId !== token.id ||
      original.originatorVersion !== 1 ||
      original.userId !== token.userId ||
      original.payload.ownerRead?.proof !== binding.proof ||
      (version > 1 && !original.revokedAt)
    )
      return null;
    return { row, binding };
  }

  async reduce(actor: Actor, tokenId: string, raw: unknown): Promise<void> {
    await this.change(actor, tokenId, reduction.parse(raw));
  }

  async rotate(
    actor: Actor & { assertCurrent: () => void },
    tokenId: string,
    expectedVersion: number,
  ): Promise<{ tokenId: string; bearer: string }> {
    actor.assertCurrent();
    await this.verifyOwner(tokenId, expectedVersion, actor.userId);
    const bearer = this.crypto.randomToken(32);
    await this.change(actor, tokenId, {
      expectedVersion,
      tokenHash: this.crypto.sha256Hex(bearer),
      assertCurrent: actor.assertCurrent,
    });
    actor.assertCurrent();
    return { tokenId, bearer };
  }

  private async change(
    actor: Actor,
    tokenId: string,
    body:
      | z.infer<typeof reduction>
      | { expectedVersion: number; tokenHash: string; assertCurrent: () => void },
  ) {
    await this.repo.transaction({ userIds: [actor.userId] }, async (tx) => {
      const user = await tx.userByHub(this.hubOrigin, actor.userId);
      const token = await tx.token(tokenId);
      if (
        user?.id !== actor.userId ||
        token?.userId !== user.id ||
        token.revokedAt ||
        !token.expiresAt ||
        token.expiresAt <= this.now() ||
        actor.expiresAt <= this.now()
      )
        throw denied();
      if (body.expectedVersion !== token.authorizationVersion)
        throw new PersonaV2Error("OPERATION_CONFLICT", "Token de gestão mudou. Atualize a lista.");
      const scope = await this.snapshot(tx.vinculos, token);
      if (!scope || scope.row.revokedAt) throw denied();
      const { row } = scope;
      const currentActions = actions.parse(row.payload.actions);
      const currentIds = agents.parse(row.payload.agentIds);
      if (!validScope({ actions: currentActions, agentIds: currentIds })) throw denied();
      if (
        "actions" in body &&
        (!body.actions.every((action) => currentActions.includes(action)) ||
          !body.agentIds.every((id) => currentIds.includes(id)) ||
          (body.actions.length === currentActions.length &&
            body.agentIds.length === currentIds.length))
      )
        throw denied();
      if ("tokenHash" in body) body.assertCurrent();
      const updated = await tx.changeToken(
        token,
        body.expectedVersion,
        "tokenHash" in body ? body.tokenHash : undefined,
      );
      await tx.vinculos.saveGrant({
        id: this.crypto.randomId(),
        userId: user.id,
        personaId: null,
        accountLinkId: null,
        profile: "gestao",
        originatorKind: "gestao_token",
        originatorId: token.id,
        originatorVersion: updated.authorizationVersion,
        expiresAt: token.expiresAt,
        payload: {
          ...row.payload,
          originatorVersion: updated.authorizationVersion,
          actions: "actions" in body ? body.actions : currentActions,
          agentIds: "actions" in body ? body.agentIds : currentIds,
        },
      });
      if (actor.expiresAt <= this.now() || token.expiresAt <= this.now()) throw denied();
      if ("tokenHash" in body) body.assertCurrent();
    });
    this.directory.disable(tokenId);
  }

  async list(actor: Actor, sessionId?: string): Promise<OwnerReadSummary[]> {
    return this.repo.transaction({ userIds: [actor.userId] }, async (tx) => {
      const user = await tx.userByHub(this.hubOrigin, actor.userId);
      if (user?.id !== actor.userId) return [];
      const tokens = await tx.listTokens(user.id);
      const result = [];
      for (const token of tokens) {
        const grant = (await this.snapshot(tx.vinculos, token))?.row;
        if (grant?.userId !== user.id || !token.expiresAt) continue;
        const permission = this.directory.active({
          tokenId: token.id,
          version: token.authorizationVersion,
          userId: user.id,
        });
        result.push({
          ...(actor.admin && grant.payload.actions.some(directoryAction)
            ? {
                directoryUntil:
                  permission &&
                  permission.sessionId === sessionId &&
                  !token.revokedAt &&
                  !grant.revokedAt
                    ? new Date(permission.until).toISOString()
                    : null,
              }
            : {}),
          tokenId: token.id,
          authorizationVersion: token.authorizationVersion,
          name: token.name,
          expiresAt: token.expiresAt.toISOString(),
          revokedAt: (token.revokedAt ?? grant.revokedAt)?.toISOString() ?? null,
          actions: grant.payload.actions,
          agentIds: grant.payload.agentIds,
        });
      }
      return result;
    });
  }

  async revoke(actor: Actor, access: string, tokenId: string): Promise<void> {
    const grantId = await this.repo.transaction({ userIds: [actor.userId] }, async (tx) => {
      const user = await tx.userByHub(this.hubOrigin, actor.userId);
      const token = await tx.token(tokenId);
      if (user?.id !== actor.userId || token?.userId !== user.id || actor.expiresAt <= this.now())
        throw denied();
      const grant = await this.snapshot(tx.vinculos, token);
      if (!grant) throw denied();
      if (!token.revokedAt) await tx.revokeToken(user.id, token.id, this.now());
      return grant.binding.grantId;
    });
    // A negativa local já está durável mesmo que a revogação no hub falhe.
    this.directory.disable(tokenId);
    await this.hub.revoke(access, "owner", grantId);
  }

  private async load(
    source: string | OwnerReference,
    oauth?: OAuthResolver,
    selection?: GestaoOAuthIdentity["selection"],
  ) {
    const ticket = typeof source === "string" ? undefined : source.oauth;
    const identity =
      typeof source === "string"
        ? await oauth?.resolve(source)
        : ticket
          ? await oauth?.resolveReview(ticket.accessHash, ticket.grantId)
          : undefined;
    if ((ticket || (typeof source === "string" && oauth)) && !identity) throw denied();
    if (
      identity &&
      (identity.hubOrigin !== this.hubOrigin ||
        identity.hubUserId !== identity.userId ||
        (typeof source !== "string" &&
          (identity.userId !== source.userId ||
            identity.tokenId !== source.tokenId ||
            identity.tokenVersion !== source.version)))
    )
      throw denied();
    if (typeof source === "string" && !identity && !/^[a-zA-Z0-9_-]{43}$/.test(source))
      throw denied();
    const ref = identity
      ? { tokenId: identity.tokenId, version: identity.tokenVersion, userId: identity.userId }
      : source;
    return this.repo.transaction({ userIds: identity ? [identity.userId] : [] }, async (tx) => {
      const token =
        typeof ref === "string"
          ? await tx.tokenByHash(this.crypto.sha256Hex(ref))
          : await tx.token(ref.tokenId);
      if (
        typeof ref !== "string" &&
        (token?.id !== ref.tokenId ||
          token.authorizationVersion !== ref.version ||
          token.userId !== ref.userId)
      )
        throw denied();
      if (!token || token.revokedAt || !token.expiresAt || token.expiresAt <= this.now())
        throw denied();
      const user = await tx.user(token.userId);
      const scope = await this.snapshot(tx.vinculos, token);
      if (
        !user ||
        !scope ||
        scope.row.revokedAt ||
        user.hubOrigin !== this.hubOrigin ||
        scope.binding.hubUserId !== user.hubUserId
      )
        throw denied();
      const { row, binding } = scope;
      if (identity) {
        // Recheck after locking the owner against concurrent OAuth revocation.
        const derived = await tx.vinculos.grant(identity.grantId);
        if (
          !derived ||
          derived.revokedAt ||
          !derived.expiresAt ||
          derived.expiresAt <= this.now() ||
          identity.accessExpiresAt <= this.now() ||
          derived.userId !== token.userId ||
          derived.originatorId !== token.id ||
          derived.originatorVersion !== token.authorizationVersion ||
          !identity.selection.actions.every((action) => derived.payload.actions.includes(action)) ||
          !identity.selection.agentIds.every((agent) => derived.payload.agentIds.includes(agent))
        )
          throw denied();
      }
      const ceiling = actions.parse(row.payload.actions);
      const selected = agents.parse(row.payload.agentIds);
      if (!validScope({ actions: ceiling, agentIds: selected })) throw denied();
      const requested = identity?.selection ?? selection;
      const effective = requested
        ? this.consent(requested, ceiling, selected)
        : {
            actions: ceiling.filter(
              (a) =>
                (a !== preparation || this.canPrepare) &&
                (!directoryPreparation(a) || this.enablePreparation) &&
                (!ownerClientPreparation(a) || this.canPrepareClients),
            ),
            agentIds: selected,
          };
      const context: OwnerGrantContext = {
        grantId: binding.grantId,
        proof: binding.proof,
        personaId: null,
        grant: {
          grantId: binding.grantId,
          accountRef: opaqueAccountRef("user", user.hubUserId),
          clientId: null,
          actions: grantActions(effective.actions),
          agentIds: effective.agentIds,
          revision: 1,
          newIds: false,
          expiresAt: token.expiresAt.toISOString(),
        },
      };
      return {
        version: token.authorizationVersion,
        context,
        actions: effective.actions,
        oauthId: identity?.grantId,
        tokenId: token.id,
        userId: user.id,
        expiresAt:
          identity && identity.accessExpiresAt < token.expiresAt
            ? identity.accessExpiresAt
            : token.expiresAt,
      };
    });
  }

  private consent(
    selection: GestaoOAuthIdentity["selection"],
    ceiling: z.infer<typeof actions>,
    selected: string[],
  ) {
    const consent = actions.parse(selection.actions);
    const ids = agents.parse(selection.agentIds);
    if (
      selection.accountLinkIds.length ||
      !validScope({ actions: consent, agentIds: ids }) ||
      (consent.includes(preparation) && !this.canPrepare) ||
      (consent.some(directoryPreparation) && !this.enablePreparation) ||
      (consent.some(ownerClientPreparation) && !this.canPrepareClients) ||
      !consent.every((action) => ceiling.includes(action)) ||
      !ids.every((id) => selected.includes(id))
    )
      throw denied();
    return { actions: consent, agentIds: ids };
  }

  async verifyOwner(
    tokenId: string,
    version: number,
    userId: string,
    selection?: GestaoOAuthIdentity["selection"],
  ): Promise<void> {
    const ref = { tokenId, version, userId };
    const scope = await this.load(ref, undefined, selection);
    if (scope.actions.some(globalAction)) await this.checkGlobal(scope.context);
    else if (scope.actions.includes(inbox)) await this.hub.requests(scope.context, 0, 1);
    else await this.verifyPersonal(scope);
    if ((await this.load(ref, undefined, selection)).context.grantId !== scope.context.grantId)
      throw denied();
  }

  private async pending(
    scope: Awaited<ReturnType<OwnerReadTokens["load"]>>,
    request: z.infer<typeof reviewInput>,
  ) {
    if (!this.enablePreparation || !scope.actions.includes(preparation) || !this.hub.review)
      throw denied();
    const item = await this.hub.review(scope.context, request.requestId);
    if (
      !item.reviewAllowed ||
      item.requestId !== request.requestId ||
      item.estado !== "pending" ||
      item.revision !== request.expectedRevision ||
      !scope.context.grant.agentIds.includes(item.agentId)
    )
      throw denied();
    return item;
  }

  // Only an authenticated human can decide. This fragment is an expiring
  // selection, not a credential. Hub CAS consumes the pending revision.
  async verifyReview(
    userId: string,
    raw: string,
    request: z.infer<typeof reviewInput>,
    oauth?: OAuthResolver,
  ): Promise<void> {
    let ref: z.infer<typeof reviewPayload>;
    try {
      if (!/^[a-zA-Z0-9_-]{1,2048}$/.test(raw)) throw denied();
      const encrypted = Buffer.from(raw, "base64url");
      if (encrypted.toString("base64url") !== raw) throw denied();
      ref = reviewPayload.parse(JSON.parse(this.crypto.decrypt(encrypted.toString("utf8"))));
    } catch {
      throw denied();
    }
    if (
      ref.userId !== userId ||
      request.requestId !== ref.requestId ||
      request.expectedRevision !== ref.expectedRevision ||
      ref.until <= this.now().getTime()
    )
      throw denied();
    const scope = await this.load(ref, oauth);
    if (ref.grantId !== scope.context.grantId) throw denied();
    const item = await this.pending(scope, request);
    if (
      item.roundId !== ref.roundId ||
      item.agentId !== ref.agentId ||
      (await this.load(ref, oauth)).context.grantId !== ref.grantId ||
      ref.until <= this.now().getTime()
    )
      throw denied();
  }

  private async checkGlobal(context: OwnerGrantContext) {
    if (!this.hub.admin) throw denied();
    z.object({ admin: z.literal(true) }).parse(await this.hub.admin(context, { kind: "verify" }));
  }
  private async previewGlobal(
    scope: Awaited<ReturnType<OwnerReadTokens["load"]>>,
    change: GlobalChange,
  ) {
    if ("kind" in change) {
      const permission = this.directory.require(scope);
      await this.checkGlobal(scope.context);
      const impact = await inspectDirectoryTool(scope, change, permission);
      await this.directory.recheck(permission);
      return this.crypto.sha256Hex(JSON.stringify(impact));
    }
    const agent = "agentId" in change;
    if (
      !this.hub.admin ||
      !scope.actions.includes(agent ? "preparar_desativacao_agente" : "preparar_status_usuario") ||
      (agent
        ? !scope.context.grant.agentIds.includes(change.agentId)
        : scope.userId === change.userId)
    )
      throw denied();
    const impact = adminImpact(
      change,
      await this.hub.admin(
        scope.context,
        agent
          ? { kind: "agent", agentId: change.agentId }
          : { kind: "user", userId: change.userId },
      ),
    );
    return this.crypto.sha256Hex(JSON.stringify(impact));
  }
  async verifyGlobalReview(
    userId: string,
    review: string,
    oauth?: OAuthResolver,
    sessionId?: string,
  ): Promise<GlobalChange> {
    let ref: z.infer<typeof adminTicket>;
    try {
      if (!/^[a-zA-Z0-9_-]{1,4096}$/.test(review)) throw denied();
      ref = adminTicket.parse(
        JSON.parse(this.crypto.decrypt(Buffer.from(review, "base64url").toString("utf8"))),
      );
    } catch {
      throw denied();
    }
    if (ref.userId !== userId || ref.until <= this.now().getTime()) throw denied();
    const scope = await this.load(ref, oauth);
    const permission = "kind" in ref.change ? this.directory.require(scope) : undefined;
    if (permission && permission.sessionId !== sessionId) throw denied();
    if (
      scope.context.grantId !== ref.grantId ||
      ref.hash !== (await this.previewGlobal(scope, ref.change)) ||
      ref.until <= this.now().getTime()
    )
      throw denied();
    if (permission) {
      await this.checkGlobal(scope.context);
      await this.directory.recheck(permission);
    }
    const current = await this.load(ref, oauth);
    if (
      current.context.grantId !== ref.grantId ||
      (permission && this.directory.active(current) !== permission) ||
      ref.until <= this.now().getTime()
    )
      throw denied();
    return ref.change;
  }
  private async verifyPersonal(scope: Awaited<ReturnType<OwnerReadTokens["load"]>>) {
    if (scope.context.grant.agentIds.length) await this.hub.agents(scope.context, 0, 1);
    else await this.queryClients(scope, { kind: "clients", offset: 0, limit: 1 });
  }

  private async queryClients(
    scope: Awaited<ReturnType<OwnerReadTokens["load"]>>,
    query: ClientQuery,
  ) {
    if (
      !this.hub.ownerClients ||
      ("agentId" in query && !scope.context.grant.agentIds.includes(query.agentId))
    )
      throw denied();
    return checkClientPage(query, await this.hub.ownerClients(scope.context, query));
  }

  private async previewClient(
    scope: Awaited<ReturnType<OwnerReadTokens["load"]>>,
    change: OwnerClientChange,
  ) {
    const { clientId } = change;
    const revoke = change.action === "revoke";
    if (
      !this.canPrepareClients ||
      !scope.actions.includes(revoke ? "preparar_revogacao_acesso" : "preparar_manutencao_cliente")
    )
      throw denied();
    const [item] = await this.queryClients(
      scope,
      revoke
        ? { kind: "link", clientId, agentId: change.agentId, offset: 0, limit: 1 }
        : { kind: "client", clientId, offset: 0, limit: 1 },
    );
    if (
      !item ||
      (!revoke &&
        item.status !==
          { approve: "pending", reject: "pending", active: "blocked", blocked: "active" }[
            change.action
          ])
    )
      throw denied();
    return { hash: this.crypto.sha256Hex(JSON.stringify(item)), expectedVersion: item.version };
  }

  async verifyClientReview(
    userId: string,
    review: string,
    oauth?: OAuthResolver,
  ): Promise<{ change: OwnerClientChange; expectedVersion: string; until: number }> {
    let ref: z.infer<typeof clientTicket>;
    try {
      if (!/^[a-zA-Z0-9_-]{1,4096}$/.test(review)) throw denied();
      const bytes = Buffer.from(review, "base64url");
      if (bytes.toString("base64url") !== review) throw denied();
      ref = clientTicket.parse(JSON.parse(this.crypto.decrypt(bytes.toString("utf8"))));
    } catch {
      throw denied();
    }
    if (ref.userId !== userId || ref.until <= this.now().getTime()) throw denied();
    const scope = await this.load(ref, oauth);
    if (scope.context.grantId !== ref.grantId) throw denied();
    const { hash, expectedVersion } = await this.previewClient(scope, ref.change);
    if (
      hash !== ref.hash ||
      (await this.load(ref, oauth)).context.grantId !== ref.grantId ||
      ref.until <= this.now().getTime()
    )
      throw denied();
    return { change: ref.change, expectedVersion, until: ref.until };
  }

  async authorize(
    bearer: string,
    call?: { name: string; arguments?: unknown },
    oauth?: OAuthResolver,
  ): Promise<ReadProjection> {
    const scope = await this.load(bearer, oauth);
    const target = call
      ? scope.actions.find((name) => name === call.name)
      : scope.actions.find((name) => name !== preparation);
    if (!target) throw denied();
    try {
      let result: ReadProjection["result"];
      let directoryPermission: DirectoryPermission | undefined;
      if (ownerClientAction(target)) {
        if (!call) await this.verifyPersonal(scope);
        else if (ownerClientPreparation(target)) {
          const change = parseOwnerClientChange(target, call.arguments);
          const { hash } = await this.previewClient(scope, change);
          const until = Math.min(this.now().getTime() + 600000, scope.expiresAt.getTime());
          const payload = clientTicket.parse({
            kind: "owner-client-preview-v1",
            userId: scope.userId,
            tokenId: scope.tokenId,
            version: scope.version,
            grantId: scope.context.grantId,
            change,
            hash,
            until,
            ...(scope.oauthId
              ? { oauth: { grantId: scope.oauthId, accessHash: this.crypto.sha256Hex(bearer) } }
              : {}),
          });
          result = {
            review: Buffer.from(this.crypto.encrypt(JSON.stringify(payload))).toString("base64url"),
            expiresAt: new Date(until).toISOString(),
            instructions:
              "Entregue o código ao proprietário para revisar a proposta em Gestão do servidor. A mudança exige confirmação no navegador.",
          };
        } else {
          const query = ownerClientQuery(target, call.arguments);
          result = clientPageResult(query, await this.queryClients(scope, query));
        }
      } else if (globalAction(target)) {
        if (!this.hub.admin) throw denied();
        if (!call) await this.checkGlobal(scope.context);
        else if (
          target === "preparar_status_usuario" ||
          target === "preparar_desativacao_agente" ||
          directoryPreparation(target)
        ) {
          const change = directoryAction(target)
            ? parseDirectoryChange(target, call.arguments)
            : legacyGlobalChange.parse(call.arguments);
          if ("kind" in change) directoryPermission = this.directory.require(scope);
          else if ("agentId" in change !== (target === "preparar_desativacao_agente"))
            throw denied();
          const hash = await this.previewGlobal(scope, change);
          const until = Math.min(
            this.now().getTime() + 600000,
            scope.expiresAt.getTime(),
            directoryPermission?.until ?? Infinity,
          );
          const payload = adminTicket.parse({
            kind: "admin-preview-v1",
            userId: scope.userId,
            tokenId: scope.tokenId,
            version: scope.version,
            grantId: scope.context.grantId,
            change,
            hash,
            until,
            ...(scope.oauthId
              ? { oauth: { grantId: scope.oauthId, accessHash: this.crypto.sha256Hex(bearer) } }
              : {}),
          });
          result = {
            review: Buffer.from(this.crypto.encrypt(JSON.stringify(payload))).toString("base64url"),
            expiresAt: new Date(until).toISOString(),
            instructions:
              "Cole o código no console de Gestão em Administração global e revise o impacto antes de confirmar.",
          };
        } else if (directoryAction(target)) {
          directoryPermission = this.directory.require(scope);
          await this.checkGlobal(scope.context);
          result = await directoryResult(scope, target, call.arguments, directoryPermission.read);
        } else if (target === "consultar_metricas_do_hub") {
          z.strictObject({}).parse(call.arguments ?? {});
          result = globalCounters.parse(await this.hub.admin(scope.context, { kind: "metrics" }));
        } else {
          const query: AdminQuery =
            target === "listar_agentes_de_usuario"
              ? {
                  kind: "userAgents",
                  ...z.strictObject({ userId: z.uuid() }).parse(call.arguments),
                }
              : { kind: "catalog", ...z.strictObject({}).parse(call.arguments ?? {}) };
          const projected = z
            .object({ items: z.array(globalAgent).max(100) })
            .parse(await this.hub.admin(scope.context, query));
          if (projected.items.some((item) => !scope.context.grant.agentIds.includes(item.agentId)))
            throw denied();
          result = projected;
        }
      } else if (target === preparation) {
        const request = reviewInput.parse(call?.arguments);
        const item = await this.pending(scope, request);
        const until = Math.min(this.now().getTime() + 900000, scope.expiresAt.getTime());
        const ticket = reviewPayload.parse({
          kind: "owner-inbox-review-v1",
          ...request,
          userId: scope.userId,
          tokenId: scope.tokenId,
          version: scope.version,
          grantId: scope.context.grantId,
          roundId: item.roundId,
          agentId: item.agentId,
          until,
          ...(scope.oauthId
            ? { oauth: { grantId: scope.oauthId, accessHash: this.crypto.sha256Hex(bearer) } }
            : {}),
        });
        const review = Buffer.from(this.crypto.encrypt(JSON.stringify(ticket))).toString(
          "base64url",
        );
        const query = new URLSearchParams({
          requestId: request.requestId,
          expectedRevision: String(request.expectedRevision),
          review,
        });
        result = {
          url: this.mcpOrigin + "/app/#/inbox?" + query.toString(),
          expiresAt: new Date(until).toISOString(),
        };
      } else {
        const { offset, limit } = call ? page.parse(call.arguments ?? {}) : { offset: 0, limit: 1 };
        const items =
          target === "listar_meus_agentes"
            ? await this.hub.agents(scope.context, offset, limit)
            : await this.hub.requests(scope.context, offset, limit);
        if (items.some((item) => !scope.context.grant.agentIds.includes(item.agentId)))
          throw denied();
        if (call)
          result = {
            items,
            offset,
            limit,
            nextOffset: items.length === limit ? offset + limit : null,
          };
      }
      if (directoryPermission) {
        await this.checkGlobal(scope.context);
        await this.directory.recheck(directoryPermission);
      }
      const current = await this.load(bearer, oauth);
      if (
        current.version !== scope.version ||
        current.oauthId !== scope.oauthId ||
        current.context.grantId !== scope.context.grantId ||
        (directoryPermission && this.directory.active(current) !== directoryPermission) ||
        !current.actions.includes(target) ||
        !scope.context.grant.agentIds.every((id) => current.context.grant.agentIds.includes(id))
      )
        throw denied();
      return { selection: { actions: current.actions }, result };
    } catch (error) {
      if (error instanceof GestaoFailure && error.httpStatus === 403) throw denied();
      throw error;
    }
  }
}
