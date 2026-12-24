import { gestaoCeilingGrantId } from "../../domain/persona-v2/gestao-oauth-record.js";
import type {
  GestaoAcaoConcedida,
  GestaoConsentimento,
  GestaoVinculoGrant,
} from "../../domain/persona-v2/gestao/concessao.js";
import type {
  GestaoOwnerCredentialKind,
  GestaoOwnerPrincipal,
} from "../../domain/ports/gestao-owner-tools.port.js";
import type { GestaoConsentSelectionV1 } from "../../domain/persona-v2/gestao-persistence.js";
import type { GestaoManualIdentity, GestaoTokenSummary } from "./gestao-tokens.js";
import type { GestaoOAuthIdentity } from "./gestao-oauth.js";

const JWT_SHAPE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

/** Runtime mapping for T02 grants. Does not rewrite M06 v1 selection or M05 `{ entries }`. */
export const gestaoOwnerActionsFromCatalog = (
  actions: readonly string[],
): readonly GestaoAcaoConcedida[] => {
  const granted = new Set<GestaoAcaoConcedida>();
  for (const action of actions) {
    if (
      action === "listar_meus_agentes" ||
      action === "listar_solicitacoes_recebidas" ||
      action === "consultar"
    ) {
      granted.add("consultar");
    }
    if (action === "preparar_decisao_de_acesso" || action === "preparar_decisao") {
      granted.add("preparar_decisao");
    }
  }
  return [...granted];
};

export const gestaoOwnerCredentialLooksLikeJwt = (value: string): boolean =>
  JWT_SHAPE.test(value.trim());

const offsetIso = (value: string | null | undefined): string | null => {
  if (!value) {
    return null;
  }
  return value.endsWith("Z") ? `${value.slice(0, -1)}+00:00` : value;
};

const grantFromSelection = (input: {
  readonly grantId: string;
  readonly accountRef: string;
  readonly revision: number;
  readonly selection: GestaoConsentSelectionV1;
  readonly expiresAt: string | null;
}): GestaoVinculoGrant | null => {
  const actions = gestaoOwnerActionsFromCatalog(input.selection.actions);
  if (actions.length === 0) {
    return null;
  }
  return {
    grantId: input.grantId,
    accountRef: input.accountRef,
    clientId: null,
    revision: input.revision,
    agentIds: [...input.selection.agentIds],
    actions,
    newIds: false,
    expiresAt: offsetIso(input.expiresAt),
  };
};

export const gestaoOwnerConsentFromSelection = (input: {
  readonly connectionId: string;
  readonly grantId: string;
  readonly accountRef: string;
  readonly revision: number;
  readonly selection: GestaoConsentSelectionV1;
  readonly expiresAt?: string | null;
}): GestaoConsentimento => {
  const grant = grantFromSelection({
    grantId: input.grantId,
    accountRef: input.accountRef,
    revision: input.revision,
    selection: input.selection,
    expiresAt: input.expiresAt ?? null,
  });
  return {
    connectionId: input.connectionId,
    perfil: "gestao",
    personaId: null,
    selectedGrantIds: grant ? [grant.grantId] : [],
    grants: grant ? [grant] : [],
  };
};

export const gestaoOwnerConsentFromTokenSummaries = (
  connectionId: string,
  summaries: readonly GestaoTokenSummary[],
  now: Date,
): GestaoConsentimento => {
  const grants: GestaoVinculoGrant[] = [];
  for (const summary of summaries) {
    if (summary.revokedAt) {
      continue;
    }
    if (summary.expiresAt && Date.parse(summary.expiresAt) <= now.getTime()) {
      continue;
    }
    const grant = grantFromSelection({
      grantId: gestaoCeilingGrantId(summary.tokenId, summary.authorizationVersion),
      accountRef: summary.tokenId,
      revision: summary.authorizationVersion,
      selection: {
        accountLinkIds: [],
        actions: summary.actions,
        agentIds: summary.agentIds,
      },
      expiresAt: summary.expiresAt,
    });
    if (grant) {
      grants.push(grant);
    }
  }
  return {
    connectionId,
    perfil: "gestao",
    personaId: null,
    selectedGrantIds: grants.map((grant) => grant.grantId),
    grants,
  };
};

export const gestaoOwnerPrincipalFromManual = (
  identity: GestaoManualIdentity,
): GestaoOwnerPrincipal =>
  principalFromIdentity({
    userId: identity.userId,
    hubOrigin: identity.hubOrigin,
    credentialKind: "manual_bearer",
    connectionId: identity.tokenId,
    grantId: gestaoCeilingGrantId(identity.tokenId, identity.tokenVersion),
    revision: identity.tokenVersion,
    selection: identity.selection,
  });

export const gestaoOwnerPrincipalFromOAuth = (
  identity: GestaoOAuthIdentity,
): GestaoOwnerPrincipal =>
  principalFromIdentity({
    userId: identity.userId,
    hubOrigin: identity.hubOrigin,
    credentialKind: "oauth_access",
    connectionId: identity.grantId,
    grantId: identity.grantId,
    revision: identity.tokenVersion,
    selection: identity.selection,
  });

const principalFromIdentity = (input: {
  readonly userId: string;
  readonly hubOrigin: string;
  readonly credentialKind: Extract<GestaoOwnerCredentialKind, "manual_bearer" | "oauth_access">;
  readonly connectionId: string;
  readonly grantId: string;
  readonly revision: number;
  readonly selection: GestaoConsentSelectionV1;
}): GestaoOwnerPrincipal => ({
  userId: input.userId,
  hubOrigin: input.hubOrigin,
  credentialKind: input.credentialKind,
  proof: null,
  connectionId: input.connectionId,
  consent: gestaoOwnerConsentFromSelection({
    connectionId: input.connectionId,
    grantId: input.grantId,
    accountRef: input.connectionId,
    revision: input.revision,
    selection: input.selection,
  }),
});
