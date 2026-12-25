import type { GestaoPermissionClient, OwnerTokenSummary } from "./use-gestao-permissions";
import { onlyClientRecords, validOwnerActions, validReduction } from "./owner-token-reduction";
import {
  clientReads,
  clientPreparations,
  GESTAO_PERMISSION_PATHS,
  type GestaoAction,
  type GestaoTokenWriteBody,
  type GestaoVinculoGrant,
} from "./gestao-permissions";

const T02_ACTIONS = new Set([
  ...clientReads,
  ...clientPreparations,
  "listar_meus_agentes",
  "listar_solicitacoes_recebidas",
  "preparar_decisao_de_acesso",
]);

const VUE_TO_T02: Readonly<Record<string, string>> = {
  consultar: "listar_solicitacoes_recebidas",
  preparar_decisao: "preparar_decisao_de_acesso",
  listar_meus_agentes: "listar_meus_agentes",
  listar_solicitacoes_recebidas: "listar_solicitacoes_recebidas",
  preparar_decisao_de_acesso: "preparar_decisao_de_acesso",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function t02Selection(body: GestaoTokenWriteBody): {
  actions: readonly string[];
  agentIds: readonly string[];
} {
  const actions = unique(
    body.grants.flatMap((grant) => grant.actions.map((action) => VUE_TO_T02[action] ?? action)),
  ).filter((action) => T02_ACTIONS.has(action));
  const agentIds = unique(body.grants.flatMap((grant) => [...grant.agentIds])).filter((id) =>
    UUID.test(id),
  );
  return { actions, agentIds };
}

const VUE_TO_M05: Readonly<Record<string, "consultar" | "solicitar" | "reenviar">> = {
  consultar: "consultar",
  solicitar: "solicitar",
  reenviar: "reenviar",
  primeiro_pedido_selecionados: "solicitar",
  primeiro_pedido_novo_id: "solicitar",
};

const M05_OFFERED_ACTIONS: readonly GestaoAction[] = ["consultar", "reenviar"];

interface GestaoPersonaLinkRow {
  readonly id: string;
  readonly hubClientId: string;
  readonly version: number;
  readonly status?: string;
}

const m05Entries = (
  body: GestaoTokenWriteBody,
  links: readonly GestaoPersonaLinkRow[],
  offered: readonly GestaoPersonaLinkRow[],
): readonly {
  accountLinkId: string;
  accountLinkVersion: number;
  actions: readonly ("consultar" | "solicitar" | "reenviar")[];
  agentIds: readonly string[];
  newAgentIds: "none" | "allowed";
  expiresAt?: string;
}[] => {
  const byClient = new Map(links.map((link) => [link.hubClientId, link]));
  return body.grants.flatMap((grant) => {
    const link = byClient.get(grant.accountRef);
    const shown = offered.filter((item) => item.hubClientId === grant.accountRef);
    if (
      !link ||
      shown.length !== 1 ||
      link.id !== shown[0]?.id ||
      link.version !== grant.revision ||
      grant.revision !== shown[0]?.version ||
      links.filter((item) => item.hubClientId === grant.accountRef).length !== 1
    ) {
      throw new Error(
        "A conta autorizada mudou. Reabra a tela e confira o vínculo antes de salvar.",
      );
    }
    const actions = unique(grant.actions.map((action) => VUE_TO_M05[action] ?? "")).filter(
      (action): action is "consultar" | "solicitar" | "reenviar" =>
        action === "consultar" || action === "solicitar" || action === "reenviar",
    );
    return [
      {
        accountLinkId: link.id,
        accountLinkVersion: link.version,
        ...(body.expiresAt !== null ? { expiresAt: body.expiresAt } : {}),
        actions,
        agentIds: grant.agentIds.filter((id) => UUID.test(id)),
        newAgentIds: grant.newIds ? ("allowed" as const) : ("none" as const),
      },
    ];
  });
};

/**
 * T02 HTTP client for the Gestão profile. Sends v1 `{ actions, agentIds }`,
 * never M05 `{ entries }`. Empty selection is zero power.
 */
export function httpGestaoOwnerTokenClient(
  api: <T>(url: string, body?: unknown) => Promise<T>,
  owner?: () => { id: string; agentIds: readonly string[] },
  readOnly = false,
  prepareDecision = false,
): GestaoPermissionClient {
  const activeAgents = new Map<string, string>();
  const listTokens = async () =>
    (
      await api<{
        tokens: OwnerTokenSummary[];
      }>("/api/gestao/tokens")
    ).tokens;
  return {
    explicitSelection: readOnly,
    agentLabel: (id) => activeAgents.get(id),
    listTokens,
    async revokeToken(tokenId) {
      if (!UUID.test(tokenId)) throw new Error("Token inválido.");
      await api("/api/gestao/tokens/" + tokenId + "/revogar", {});
    },
    async reduceToken(token, selection) {
      if (
        !readOnly ||
        !UUID.test(token.tokenId) ||
        !validReduction(token, selection) ||
        !selection.agentIds.every((id) => UUID.test(id))
      )
        throw new Error("Confira as permissões atuais antes de reduzir o acesso.");
      await api("/api/gestao/tokens/" + token.tokenId + "/reduzir", {
        expectedVersion: token.authorizationVersion,
        actions: selection.actions,
        agentIds: selection.agentIds,
      });
    },
    async listOffered() {
      const current = owner?.();
      if (!current?.id) return Promise.resolve([]);
      if (readOnly) {
        activeAgents.clear();
        for (let page = 1; page <= 5; page++) {
          const data = await api<{
            items: { agentId: string; name: string; status: string }[];
            total: number;
            page: number;
            scope: string;
          }>("/api/gestao/catalogo?scope=personal&status=active&page=" + page + "&pageSize=100");
          if (
            data.scope !== "personal" ||
            data.page !== page ||
            data.total > 500 ||
            data.items.length > 100
          )
            throw new Error("Catálogo indisponível.");
          for (const item of data.items)
            if (UUID.test(item.agentId) && item.status === "active")
              activeAgents.set(item.agentId, item.name);
          if (page * 100 >= data.total) break;
        }
      }
      return Promise.resolve<readonly GestaoVinculoGrant[]>([
        {
          grantId: current.id,
          accountRef: current.id,
          clientId: null,
          revision: 1,
          actions: readOnly
            ? [
                "listar_meus_agentes",
                "consultar",
                ...clientReads,
                ...(prepareDecision ? ["preparar_decisao" as const, ...clientPreparations] : []),
              ]
            : ["listar_meus_agentes", "consultar", "preparar_decisao"],
          agentIds: readOnly
            ? [...activeAgents.keys()]
            : unique(current.agentIds).filter((id) => UUID.test(id)),
          newIds: false,
          expiresAt: null,
        },
      ]);
    },
    async issue(body) {
      const selection = t02Selection(body);
      if (
        readOnly &&
        (!body.expiresAt ||
          !(Date.parse(body.expiresAt) > Date.now()) ||
          !selection.actions.length ||
          (!prepareDecision && selection.actions.some((a) => a.startsWith("preparar_"))) ||
          !validOwnerActions(selection.actions) ||
          (!selection.agentIds.length && !onlyClientRecords(selection.actions)) ||
          selection.agentIds.length > 100 ||
          selection.agentIds.some((id) => !activeAgents.has(id)))
      )
        throw new Error("Confira prazo, permissões e agentes.");
      const issued = await api<{ tokenId: string; bearer: string }>("/api/gestao/tokens", {
        ...(readOnly ? { attemptId: crypto.randomUUID() } : {}),
        name: body.name,
        expiresAt: body.expiresAt,
        actions: selection.actions,
        agentIds: selection.agentIds,
      });
      return { tokenId: issued.tokenId, secret: issued.bearer };
    },
    async rotate(tokenId, expectedVersion, body) {
      if (readOnly) throw new Error("Rotação indisponível.");
      const selection = t02Selection(body);
      const rotated = await api<{ tokenId: string; bearer: string; authorizationVersion?: number }>(
        `/api/gestao/tokens/${tokenId}/rotacionar`,
        {
          expectedVersion,
          name: body.name,
          expiresAt: body.expiresAt,
          actions: selection.actions,
          agentIds: selection.agentIds,
        },
      );
      return {
        tokenId: rotated.tokenId,
        secret: rotated.bearer,
        version: rotated.authorizationVersion ?? expectedVersion + 1,
      };
    },
    async inspect(tokenId) {
      const row = (await listTokens()).find((item) => item.tokenId === tokenId);
      if (!row) throw new Error("Confirme a emissão na lista de tokens antes de continuar.");
      return { tokenId, name: row.name };
    },
    revokeConnection() {
      return Promise.reject(new Error("Revogação de conexão indisponível."));
    },
  };
}

/**
 * Isolated M05 HTTP client for the Vue persona profile. Sends `{ entries }`.
 * Empty entries are zero. No vínculo → empty offered. T02 stays v1 selection.
 */
export function httpGestaoPersonaEntriesClient(
  api: <T>(url: string, body?: unknown) => Promise<T>,
  personaId: string,
): GestaoPermissionClient {
  const originator: {
    kind: "persona_token";
    id: string;
    version: number;
    personaId: string;
  } = {
    kind: "persona_token",
    id: crypto.randomUUID(),
    version: 1,
    personaId,
  };
  let offered: readonly GestaoPersonaLinkRow[] = [];
  const loadLinks = async (): Promise<readonly GestaoPersonaLinkRow[]> => {
    const listed = await api<{ contas: GestaoPersonaLinkRow[] }>(
      GESTAO_PERMISSION_PATHS.personaAccounts(personaId),
    );
    return listed.contas.filter((row) => row.status === undefined || row.status === "active");
  };
  const writeEntries = async (
    body: GestaoTokenWriteBody,
  ): Promise<{ tokenId: string; secret: string }> => {
    const links = await loadLinks();
    const entries = m05Entries(body, links, offered);
    await api(GESTAO_PERMISSION_PATHS.personaGrants(personaId), { originator, entries });
    await api(GESTAO_PERMISSION_PATHS.personaConsent(personaId), { originator, entries });
    return { tokenId: originator.id, secret: "" };
  };
  return {
    async listOffered(): Promise<readonly GestaoVinculoGrant[]> {
      const links = await loadLinks();
      offered = links;
      return links.map((link) => ({
        grantId: link.id,
        accountRef: link.hubClientId,
        clientId: link.hubClientId,
        revision: link.version,
        agentIds: [],
        actions: [...M05_OFFERED_ACTIONS],
        newIds: false,
        expiresAt: null,
      }));
    },
    issue: writeEntries,
    async rotate(_tokenId, expectedVersion, body) {
      originator.version = expectedVersion;
      const issued = await writeEntries(body);
      originator.version = expectedVersion + 1;
      return { ...issued, version: originator.version };
    },
    inspect() {
      return Promise.reject(
        new Error("Confirme as permissões no servidor. Não reenvie automaticamente."),
      );
    },
    revokeConnection() {
      return Promise.reject(new Error("Revogação de conexão indisponível."));
    },
  };
}
