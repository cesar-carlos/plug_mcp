import {
  TOKEN_JSON_BYTES,
  TOKEN_REQUEST_TOO_LARGE,
} from "../../../src/domain/persona-v2/admin-request-limits";

export const clientLabels = {
  listar_meus_clientes: "Listar todos os meus clientes",
  consultar_meu_cliente: "Consultar cadastro de cliente por ID",
  listar_clientes_do_agente: "Listar clientes dos agentes selecionados",
  preparar_manutencao_cliente: "Preparar aprovação, recusa, bloqueio ou reativação de cliente",
  preparar_revogacao_acesso: "Preparar revogação do acesso de um cliente ao agente",
};
export const clientReads = [
  "listar_meus_clientes",
  "consultar_meu_cliente",
  "listar_clientes_do_agente",
] as const;
export const clientPreparations = [
  "preparar_manutencao_cliente",
  "preparar_revogacao_acesso",
] as const;
export const GESTAO_ACTIONS = [
  ...clientReads,
  ...clientPreparations,
  "consultar",
  "primeiro_pedido_selecionados",
  "primeiro_pedido_novo_id",
  "reenviar",
  "reabrir",
  "listar_meus_agentes",
  "preparar_decisao",
] as const;

export type GestaoAction = (typeof GESTAO_ACTIONS)[number];

export type GestaoPermissionSurface = "authorize_account" | "issue_token" | "grant_sources";

export type GestaoPermissionProfile = "cliente" | "gestao";

export type GestaoActorRole = "client" | "user" | "admin" | "none";

export interface GestaoVinculoGrant {
  readonly grantId: string;
  readonly accountRef: string;
  readonly clientId: string | null;
  readonly revision: number;
  readonly agentIds: readonly string[];
  readonly actions: readonly GestaoAction[];
  readonly newIds: boolean;
  readonly expiresAt: string | null;
}

export interface GestaoConsentimento {
  readonly connectionId: string;
  readonly perfil: GestaoPermissionProfile;
  readonly personaId: string | null;
  readonly selectedGrantIds: readonly string[];
  readonly grants: readonly GestaoVinculoGrant[];
}

export interface GestaoBindingDraft {
  grantId: string;
  accountRef: string;
  accountLabel: string;
  selected: boolean;
  actions: GestaoAction[];
  agentIds: string[];
  newIds: boolean;
  expiresAt: string | null;
}

export interface GestaoEffectiveScope {
  readonly accountRef: string;
  readonly accountLabel: string;
  readonly actions: readonly GestaoAction[];
  readonly agentIds: readonly string[];
  readonly newIds: boolean;
  readonly expiresAt: string | null;
  readonly empty: boolean;
}

export interface GestaoSecretState {
  readonly tokenId: string | null;
  readonly secret: string | null;
  readonly revealed: boolean;
  readonly lost: boolean;
  readonly blockedUntilInspect: boolean;
}

export interface GestaoConnectionRow {
  readonly connectionId: string;
  readonly perfil: GestaoPermissionProfile;
  readonly label: string;
  readonly status: "vigente" | "revogada";
}

export interface GestaoTokenWriteBody {
  readonly name: string;
  readonly expiresAt: string | null;
  readonly grants: readonly {
    readonly accountRef: string;
    readonly revision: number;
    readonly actions: readonly GestaoAction[];
    readonly agentIds: readonly string[];
    readonly newIds: boolean;
  }[];
}

export const W03_PERSONA_PERMISSIONS_MOUNT = "gestao-permissions-mount";
export const W03_GESTAO_PERMISSIONS_MOUNT = "gestao-management-permissions-mount";

export const GESTAO_PERMISSION_PATHS = {
  personaAccounts: (personaId: string): string => `/api/admin/personas/${personaId}/contas`,
  personaGrants: (personaId: string): string => `/api/admin/personas/${personaId}/grants`,
  personaConsent: (personaId: string): string => `/api/admin/personas/${personaId}/consentimento`,
  personaPower: (personaId: string): string => `/api/admin/personas/${personaId}/poder`,
  gestaoTokens: "/api/gestao/tokens",
  gestaoTokenEdit: (id: string): string => `/api/gestao/tokens/${id}/editar`,
  gestaoTokenRotate: (id: string): string => `/api/gestao/tokens/${id}/rotacionar`,
  gestaoTokenRevoke: (id: string): string => `/api/gestao/tokens/${id}/revogar`,
  gestaoConnections: "/api/gestao/conexoes",
  gestaoConnectionRevoke: (id: string): string => `/api/gestao/conexoes/${id}/revogar`,
} as const;

export const PERMISSION_SURFACE_COPY: Record<
  GestaoPermissionSurface,
  { title: string; summary: string }
> = {
  authorize_account: {
    title: "Autorizar conta",
    summary: "Escolhe quais contas Client este token ou consentimento pode usar na gestão.",
  },
  issue_token: {
    title: "Emitir token",
    summary: "Cria ou rotaciona a credencial. O segredo aparece uma vez e não é recuperável.",
  },
  grant_sources: {
    title: "Conceder acesso a fontes",
    summary:
      "Skills e bases publicadas continuam no editor de token da persona; não nascem desta autorização.",
  },
};

export const GESTAO_ACTION_LABELS: Record<GestaoAction, string> = {
  ...clientLabels,
  consultar: "Consultar",
  primeiro_pedido_selecionados: "Primeiro pedido a IDs escolhidos",
  primeiro_pedido_novo_id: "Primeiro pedido a ID novo",
  reenviar: "Reenviar aviso",
  reabrir: "Reabrir pedido",
  listar_meus_agentes: "Listar meus agentes",
  preparar_decisao: "Preparar decisão",
};

export const OAUTH_INVALIDATION_WARNING =
  "Editar ou rotacionar este token invalida as conexões OAuth derivadas. As demais conexões permanecem. Revogar uma conexão não atinge as outras.";

export const LOST_SECRET_GUIDANCE =
  "O valor secreto não pode ser recuperado. Confira a lista e, se o cadastro existir sem o segredo, rotacione de forma explícita. Isso invalida o valor anterior.";

export const OMITTED_SELECTION_IS_ZERO =
  "Conta desmarcada ou campo omitido equivale a zero poder de gestão. Nada começa selecionado, inclusive para Admin.";

export function emptySecretState(): GestaoSecretState {
  return {
    tokenId: null,
    secret: null,
    revealed: false,
    lost: false,
    blockedUntilInspect: false,
  };
}

export function initialSelectedGrantIds(_role: GestaoActorRole): readonly string[] {
  return [];
}

export function emptyBindingDraft(
  grant: GestaoVinculoGrant,
  accountLabel: string,
): GestaoBindingDraft {
  return {
    grantId: grant.grantId,
    accountRef: grant.accountRef,
    accountLabel,
    selected: false,
    actions: [],
    agentIds: [],
    newIds: false,
    expiresAt: grant.expiresAt,
  };
}

export function draftsFromOffered(
  offered: readonly GestaoVinculoGrant[],
  labels: Readonly<Record<string, string>>,
): GestaoBindingDraft[] {
  return offered.map((grant) =>
    emptyBindingDraft(grant, labels[grant.accountRef] ?? grant.accountRef),
  );
}

export function selectedGrantIdsFromForm(
  offered: readonly GestaoVinculoGrant[],
  checkedIds: readonly string[] | undefined,
): readonly string[] {
  if (checkedIds === undefined) {
    return [];
  }
  const offeredIds = new Set(offered.map((grant) => grant.grantId));
  return checkedIds.filter((id) => offeredIds.has(id));
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function minExpiry(left: string | null, right: string | null): string | null {
  if (left === null) {
    return right;
  }
  if (right === null) {
    return left;
  }
  return Date.parse(left) <= Date.parse(right) ? left : right;
}

export function intersectGrant(
  token: GestaoVinculoGrant,
  consent: GestaoVinculoGrant | undefined,
  accountLabel: string,
): GestaoEffectiveScope {
  if (!consent) {
    return {
      accountRef: token.accountRef,
      accountLabel,
      actions: [],
      agentIds: [],
      newIds: false,
      expiresAt: token.expiresAt,
      empty: true,
    };
  }
  const actions = token.actions.filter((action) => consent.actions.includes(action));
  const agentIds = token.agentIds.filter((id) => consent.agentIds.includes(id));
  const newIds = token.newIds && consent.newIds;
  const empty = actions.length === 0 && agentIds.length === 0 && !newIds;
  return {
    accountRef: token.accountRef,
    accountLabel,
    actions,
    agentIds,
    newIds,
    expiresAt: minExpiry(token.expiresAt, consent.expiresAt),
    empty,
  };
}

export function effectiveScopes(
  tokenGrants: readonly GestaoVinculoGrant[],
  consent: Pick<GestaoConsentimento, "selectedGrantIds" | "grants">,
  labels: Readonly<Record<string, string>>,
): GestaoEffectiveScope[] {
  const selected = new Set(consent.selectedGrantIds);
  const consentById = new Map(consent.grants.map((grant) => [grant.grantId, grant]));
  return tokenGrants.map((grant) => {
    const chosen = selected.has(grant.grantId) ? consentById.get(grant.grantId) : undefined;
    return intersectGrant(grant, chosen, labels[grant.accountRef] ?? grant.accountRef);
  });
}

export function scopesFromDrafts(drafts: readonly GestaoBindingDraft[]): GestaoEffectiveScope[] {
  return drafts.map((draft) => {
    const actions = draft.selected ? unique(draft.actions) : [];
    const agentIds = draft.selected ? unique(draft.agentIds) : [];
    const newIds = draft.selected && draft.newIds;
    return {
      accountRef: draft.accountRef,
      accountLabel: draft.accountLabel,
      actions,
      agentIds,
      newIds,
      expiresAt: draft.expiresAt,
      empty: !draft.selected || (actions.length === 0 && agentIds.length === 0 && !newIds),
    };
  });
}

export function mixesBindings(
  accountRef: string,
  actionsFromAccountRef: string,
  agentsFromAccountRef: string,
): boolean {
  return actionsFromAccountRef !== accountRef || agentsFromAccountRef !== accountRef;
}

export function newGrantRestoresRevoked(previousGrantId: string, nextGrantId: string): boolean {
  return previousGrantId === nextGrantId;
}

export function toggleGroupSelection(
  drafts: readonly GestaoBindingDraft[],
  grantId: string,
  selected: boolean,
  offered: GestaoVinculoGrant | undefined,
): GestaoBindingDraft[] {
  return drafts.map((draft) => {
    if (draft.grantId !== grantId) {
      return draft;
    }
    if (!selected || !offered) {
      return { ...draft, selected: false, actions: [], agentIds: [], newIds: false };
    }
    return {
      ...draft,
      selected: true,
      actions: [...offered.actions],
      agentIds: [...offered.agentIds],
      newIds: offered.newIds,
    };
  });
}

export function presentIssuedSecret(tokenId: string, secret: string): GestaoSecretState {
  return {
    tokenId,
    secret,
    revealed: false,
    lost: false,
    blockedUntilInspect: false,
  };
}

export function markLostSecret(
  state: GestaoSecretState,
  tokenId: string | null,
): GestaoSecretState {
  return {
    tokenId: tokenId ?? state.tokenId,
    secret: null,
    revealed: false,
    lost: true,
    blockedUntilInspect: true,
  };
}

export function inspectAfterLostSecret(state: GestaoSecretState): GestaoSecretState {
  return {
    ...state,
    blockedUntilInspect: false,
    secret: null,
    revealed: false,
    lost: false,
  };
}

export function hideSecret(state: GestaoSecretState): GestaoSecretState {
  return { ...state, revealed: false };
}

export function revokeOneConnection(
  rows: readonly GestaoConnectionRow[],
  connectionId: string,
): GestaoConnectionRow[] {
  return rows.map((row) =>
    row.connectionId === connectionId ? { ...row, status: "revogada" } : row,
  );
}

export function offeredActions(grant: GestaoVinculoGrant | undefined): readonly GestaoAction[] {
  return grant?.actions ?? [];
}

export function offeredAgentIds(grant: GestaoVinculoGrant | undefined): readonly string[] {
  return grant?.agentIds ?? [];
}

function clipToOffered<T>(chosen: readonly T[], allowed: readonly T[]): T[] {
  return unique(chosen).filter((item) => allowed.includes(item));
}

export function grantsForWrite(
  drafts: readonly GestaoBindingDraft[],
  offered: readonly GestaoVinculoGrant[],
): GestaoTokenWriteBody["grants"] {
  const offeredById = new Map(offered.map((grant) => [grant.grantId, grant]));
  return drafts.flatMap((draft) => {
    if (!draft.selected) {
      return [];
    }
    const grant = offeredById.get(draft.grantId);
    if (!grant) {
      return [];
    }
    return [
      {
        accountRef: grant.accountRef,
        revision: grant.revision,
        actions: clipToOffered(draft.actions, grant.actions),
        agentIds: clipToOffered(draft.agentIds, grant.agentIds),
        newIds: draft.newIds && grant.newIds,
      },
    ];
  });
}

export function gestaoTokenWriteBody(
  name: string,
  expiresAt: string | null,
  drafts: readonly GestaoBindingDraft[],
  offered: readonly GestaoVinculoGrant[],
): GestaoTokenWriteBody {
  return { name, expiresAt, grants: grantsForWrite(drafts, offered) };
}

export function gestaoTokenRequestSize(body: GestaoTokenWriteBody): {
  bytes: number;
  percent: number;
  exceeded: boolean;
  nearLimit: boolean;
  message: string | null;
} {
  const bytes = new TextEncoder().encode(JSON.stringify(body)).byteLength;
  const exceeded = bytes > TOKEN_JSON_BYTES;
  return {
    bytes,
    percent: Math.ceil((bytes * 100) / TOKEN_JSON_BYTES),
    exceeded,
    nearLimit: bytes >= TOKEN_JSON_BYTES * 0.8,
    message: exceeded ? TOKEN_REQUEST_TOO_LARGE : null,
  };
}

export function canSubmitPermissionWrite(
  secret: GestaoSecretState,
  size: { exceeded: boolean },
): boolean {
  return !secret.blockedUntilInspect && !secret.lost && !size.exceeded;
}

export function staleGeneration(expected: number, current: number): boolean {
  return expected !== current;
}
