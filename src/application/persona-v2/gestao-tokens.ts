import type { CryptoPort } from "../../domain/ports/crypto.port.js";
import type {
  GestaoAuthorityPort,
  GestaoConsoleSession,
  GestaoCredentialRepositoryPort,
  GestaoCredentialStore,
  GestaoVinculoCredentialStore,
} from "../../domain/ports/gestao-credential.port.js";
import { pareceSegredoEmTexto } from "../../domain/entities/parece-segredo.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  gestaoConsentSelectionV1Schema,
  type GestaoConsentSelectionV1,
  type GestaoUserToken,
} from "../../domain/persona-v2/gestao-persistence.js";
import { gestaoCeilingGrantId } from "../../domain/persona-v2/gestao-oauth-record.js";
import { GESTAO_ACTIONS } from "./gestao-catalog.js";

const allowedActions = new Set<string>(GESTAO_ACTIONS);

export interface GestaoTokenSummary {
  readonly tokenId: string;
  readonly name: string;
  readonly authorizationVersion: number;
  readonly expiresAt: string | null;
  readonly revokedAt: string | null;
  readonly actions: readonly string[];
  readonly agentIds: readonly string[];
}

export interface GestaoManualIdentity {
  readonly userId: string;
  readonly hubOrigin: string;
  readonly hubUserId: string;
  readonly tokenId: string;
  readonly tokenVersion: number;
  readonly admin: boolean;
  readonly selection: GestaoConsentSelectionV1;
}

const parseSelection = (value: {
  actions?: readonly string[];
  agentIds?: readonly string[];
}): GestaoConsentSelectionV1 => {
  const actions = [...(value.actions ?? [])];
  if (actions.some((action) => !allowedActions.has(action))) {
    throw new PersonaV2Error("INVALID_PLAN", "Ação de gestão desconhecida.");
  }
  return gestaoConsentSelectionV1Schema.parse({
    accountLinkIds: [],
    actions,
    agentIds: [...(value.agentIds ?? [])],
  });
};

const assertSessionTime = (session: GestaoConsoleSession, now: Date): void => {
  if (session.expiresAt <= now) {
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão expirou antes da gravação.");
  }
};

const assertName = (name: string): string => {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 200 || pareceSegredoEmTexto(trimmed)) {
    throw new PersonaV2Error("INVALID_PLAN", "Concessão ou prazo inválidos.");
  }
  return trimmed;
};

export class GestaoTokens {
  constructor(
    private readonly repository: GestaoCredentialRepositoryPort,
    private readonly crypto: CryptoPort,
    private readonly authority: GestaoAuthorityPort,
    private readonly now: () => Date,
  ) {}

  async issue(
    session: GestaoConsoleSession,
    input: {
      name: string;
      expiresAt: Date | null;
      actions?: readonly string[];
      agentIds?: readonly string[];
    },
  ): Promise<{ tokenId: string; bearer: string }> {
    const name = assertName(input.name);
    if (input.expiresAt !== null && input.expiresAt <= this.now()) {
      throw new PersonaV2Error("INVALID_PLAN", "Concessão ou prazo inválidos.");
    }
    const selection = parseSelection(input);
    const bearer = this.crypto.randomToken(32);
    const tokenId = this.crypto.randomId();
    await this.repository.transaction({ userIds: [session.userId] }, async (store) => {
      const user = await store.saveUser({
        id: session.userId,
        hubOrigin: session.hubOrigin,
        hubUserId: session.hubUserId,
      });
      const role = await this.authority.current(user.id, user.hubOrigin, user.hubUserId);
      if (!role.active) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Papel de gestão indisponível.");
      }
      const token = await store.issueToken({
        id: tokenId,
        userId: user.id,
        name,
        tokenHash: this.crypto.sha256Hex(bearer),
        expiresAt: input.expiresAt,
      });
      await store.vinculos.saveGrant({
        id: gestaoCeilingGrantId(token.id, token.authorizationVersion),
        profile: "gestao",
        originatorKind: "gestao_token",
        originatorId: token.id,
        originatorVersion: token.authorizationVersion,
        personaId: null,
        userId: user.id,
        accountLinkId: null,
        payload: {
          profile: "gestao",
          originatorKind: "gestao_token",
          originatorId: token.id,
          originatorVersion: token.authorizationVersion,
          actions: selection.actions,
          agentIds: selection.agentIds,
          ...(input.expiresAt ? { expiresAt: input.expiresAt.toISOString() } : {}),
        },
        expiresAt: input.expiresAt,
      });
      assertSessionTime(session, this.now());
    });
    return { tokenId, bearer };
  }

  async list(session: GestaoConsoleSession): Promise<readonly GestaoTokenSummary[]> {
    return this.repository.transaction({ userIds: [session.userId] }, async (store) => {
      const tokens = await store.listTokens(session.userId);
      assertSessionTime(session, this.now());
      const summaries: GestaoTokenSummary[] = [];
      for (const token of tokens) {
        summaries.push(await this.summary(store, token));
      }
      return summaries;
    });
  }

  async change(
    session: GestaoConsoleSession,
    input: {
      tokenId: string;
      expectedVersion: number;
      name: string;
      expiresAt: Date | null;
      actions?: readonly string[];
      agentIds?: readonly string[];
    },
    rotate = false,
  ): Promise<{ tokenId: string; bearer?: string }> {
    const name = assertName(input.name);
    if (input.expiresAt !== null && input.expiresAt <= this.now()) {
      throw new PersonaV2Error("INVALID_PLAN", "Concessão ou prazo inválidos.");
    }
    const selection = parseSelection(input);
    const bearer = rotate ? this.crypto.randomToken(32) : undefined;
    await this.repository.transaction({ userIds: [session.userId] }, async (store) => {
      const role = await this.requireActive(store, session);
      const current = await store.token(input.tokenId);
      if (!current) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão indisponível.");
      }
      if (current.userId !== session.userId) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão indisponível.");
      }
      const token = await store.changeToken(
        { id: current.id, userId: current.userId, name, expiresAt: input.expiresAt },
        input.expectedVersion,
        bearer ? this.crypto.sha256Hex(bearer) : undefined,
      );
      await store.vinculos.saveGrant({
        id: gestaoCeilingGrantId(token.id, token.authorizationVersion),
        profile: "gestao",
        originatorKind: "gestao_token",
        originatorId: token.id,
        originatorVersion: token.authorizationVersion,
        personaId: null,
        userId: session.userId,
        accountLinkId: null,
        payload: {
          profile: "gestao",
          originatorKind: "gestao_token",
          originatorId: token.id,
          originatorVersion: token.authorizationVersion,
          actions: selection.actions,
          agentIds: selection.agentIds,
          ...(input.expiresAt ? { expiresAt: input.expiresAt.toISOString() } : {}),
        },
        expiresAt: input.expiresAt,
      });
      void role;
      assertSessionTime(session, this.now());
    });
    return bearer ? { tokenId: input.tokenId, bearer } : { tokenId: input.tokenId };
  }

  async revoke(session: GestaoConsoleSession, tokenId: string): Promise<void> {
    await this.repository.transaction({ userIds: [session.userId] }, async (store) => {
      await this.requireActive(store, session);
      await store.revokeToken(session.userId, tokenId, this.now());
      assertSessionTime(session, this.now());
    });
  }

  async resolveManual(bearer: string): Promise<GestaoManualIdentity> {
    const tokenHash = this.crypto.sha256Hex(bearer);
    return this.repository.transaction({ userIds: [] }, async (store) => {
      const token = await store.tokenByHash(tokenHash);
      if (!token || token.revokedAt || (token.expiresAt && token.expiresAt <= this.now())) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Token de gestão inválido ou expirado.", {
          authorizationReason: token?.revokedAt
            ? "token_revoked"
            : token?.expiresAt && token.expiresAt <= this.now()
              ? "token_expired"
              : "identity_invalid",
        });
      }
      const user = await store.user(token.userId);
      if (!user) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Titular de gestão indisponível.", {
          authorizationReason: "identity_invalid",
        });
      }
      const role = await this.authority.current(user.id, user.hubOrigin, user.hubUserId);
      if (!role.active) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Papel de gestão indisponível.", {
          authorizationReason: "authorization_changed",
        });
      }
      const ceiling = await store.vinculos.grant(
        gestaoCeilingGrantId(token.id, token.authorizationVersion),
      );
      if (!ceiling || ceiling.revokedAt) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Concessão de gestão indisponível.", {
          authorizationReason: "grant_revoked",
        });
      }
      return {
        userId: user.id,
        hubOrigin: user.hubOrigin,
        hubUserId: user.hubUserId,
        tokenId: token.id,
        tokenVersion: token.authorizationVersion,
        admin: role.admin,
        selection: {
          accountLinkIds: [],
          actions: ceiling.payload.actions,
          agentIds: ceiling.payload.agentIds,
        },
      };
    });
  }

  private async requireActive(
    store: GestaoCredentialStore & { readonly vinculos: GestaoVinculoCredentialStore },
    session: GestaoConsoleSession,
  ): Promise<{ active: true; admin: boolean }> {
    const user = await store.user(session.userId);
    if (!user) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Titular de gestão indisponível.");
    }
    const role = await this.authority.current(user.id, user.hubOrigin, user.hubUserId);
    if (!role.active) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Papel de gestão indisponível.");
    }
    return { active: true, admin: role.admin };
  }

  private async summary(
    store: GestaoCredentialStore & { readonly vinculos: GestaoVinculoCredentialStore },
    token: GestaoUserToken,
  ): Promise<GestaoTokenSummary> {
    const ceiling = await store.vinculos.grant(
      gestaoCeilingGrantId(token.id, token.authorizationVersion),
    );
    return {
      tokenId: token.id,
      name: token.name,
      authorizationVersion: token.authorizationVersion,
      expiresAt: token.expiresAt?.toISOString() ?? null,
      revokedAt: token.revokedAt?.toISOString() ?? null,
      actions: ceiling && !ceiling.revokedAt ? ceiling.payload.actions : [],
      agentIds: ceiling && !ceiling.revokedAt ? ceiling.payload.agentIds : [],
    };
  }
}
