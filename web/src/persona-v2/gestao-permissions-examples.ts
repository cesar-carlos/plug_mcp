import type {
  GestaoConsentimento,
  GestaoConnectionRow,
  GestaoVinculoGrant,
} from "./gestao-permissions";

const MATRIZ_GRANT: GestaoVinculoGrant = {
  grantId: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
  accountRef: "acct_matriz_opaque_00001",
  clientId: "11111111-1111-4111-8111-111111111111",
  revision: 2,
  agentIds: [],
  actions: ["consultar", "primeiro_pedido_novo_id"],
  newIds: true,
  expiresAt: "2027-01-22T22:00:00.000-04:00",
};

const SUL_GRANT: GestaoVinculoGrant = {
  grantId: "dddddddd-dddd-4ddd-8ddd-ddddddddddd2",
  accountRef: "acct_filial_sul_opaque01",
  clientId: "22222222-2222-4222-8222-222222222222",
  revision: 2,
  agentIds: ["44444444-4444-4444-8444-444444444444"],
  actions: ["consultar", "primeiro_pedido_selecionados"],
  newIds: false,
  expiresAt: "2027-01-22T22:00:00.000-04:00",
};

const NORTE_GRANT: GestaoVinculoGrant = {
  grantId: "dddddddd-dddd-4ddd-8ddd-ddddddddddd4",
  accountRef: "acct_filial_norte_opaque1",
  clientId: "33333333-3333-4333-8333-333333333333",
  revision: 1,
  agentIds: [],
  actions: ["consultar"],
  newIds: false,
  expiresAt: "2027-01-22T22:00:00.000-04:00",
};

const GESTAO_USER_GRANT: GestaoVinculoGrant = {
  grantId: "dddddddd-dddd-4ddd-8ddd-ddddddddddd3",
  accountRef: "acct_gestao_user_opaque01",
  clientId: null,
  revision: 1,
  agentIds: ["44444444-4444-4444-8444-444444444444"],
  actions: ["consultar", "preparar_decisao"],
  newIds: false,
  expiresAt: "2027-01-22T22:00:00.000-04:00",
};

/** Frozen P00 grant examples plus Norte (V03) for the console prototype. */
export const GESTAO_PERMISSION_EXAMPLES = {
  labels: {
    acct_matriz_opaque_00001: "Matriz",
    acct_filial_sul_opaque01: "Filial Sul",
    acct_filial_norte_opaque1: "Filial Norte",
    acct_gestao_user_opaque01: "Proprietário sem persona",
  },
  byBinding: {
    connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc1",
    perfil: "cliente",
    personaId: "55555555-5555-4555-8555-555555555555",
    selectedGrantIds: [MATRIZ_GRANT.grantId, SUL_GRANT.grantId],
    grants: [MATRIZ_GRANT, SUL_GRANT, NORTE_GRANT],
  },
  emptySelection: {
    connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc2",
    perfil: "cliente",
    personaId: "55555555-5555-4555-8555-555555555555",
    selectedGrantIds: [],
    grants: [MATRIZ_GRANT],
  },
  ownerWithoutPersona: {
    connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc3",
    perfil: "gestao",
    personaId: null,
    selectedGrantIds: [GESTAO_USER_GRANT.grantId],
    grants: [GESTAO_USER_GRANT],
  },
  revokedOtherInstance: {
    connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc4",
    perfil: "cliente",
    personaId: "55555555-5555-4555-8555-555555555555",
    selectedGrantIds: [],
    grants: [],
  },
  connections: [
    {
      connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc1",
      perfil: "cliente",
      label: "ChatGPT da persona",
      status: "vigente",
    },
    {
      connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc3",
      perfil: "gestao",
      label: "Gestão do servidor",
      status: "vigente",
    },
  ],
} as const satisfies {
  labels: Record<string, string>;
  byBinding: GestaoConsentimento;
  emptySelection: GestaoConsentimento;
  ownerWithoutPersona: GestaoConsentimento;
  revokedOtherInstance: GestaoConsentimento;
  connections: readonly GestaoConnectionRow[];
};

export const GESTAO_PERMISSION_UNAVAILABLE =
  "As rotas de permissão ainda não estão compostas. P00 liga M05 e M06; o console programa contra os exemplos congelados.";
