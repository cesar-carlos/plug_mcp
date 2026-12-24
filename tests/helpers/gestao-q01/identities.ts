/**
 * Reproducible Q01 identities. Similar display names, distinct IDs.
 * These are fixtures only — never operational accounts.
 */
export type GestaoQ01BrowserProfile = "client" | "gestao";

export type GestaoQ01ClientStatus = "active" | "pending" | "blocked";

export type GestaoQ01AgentKind = "owned-two-databases" | "foreign" | "offline";

export interface GestaoQ01UserFixture {
  readonly id: string;
  readonly email: string;
  readonly password: string;
  readonly displayName: string;
  readonly role:
    "cadastro-manager" | "agent-owner" | "admin" | "foreign-owner" | "owner-without-client";
  readonly hasClient: boolean;
  readonly hasPersona: boolean;
}

export interface GestaoQ01ClientFixture {
  readonly id: string;
  readonly slug: "matriz" | "filial-sul" | "filial-norte" | "pendente" | "bloqueado";
  readonly name: string;
  readonly email: string;
  readonly password: string;
  readonly status: GestaoQ01ClientStatus;
  readonly ownerUserId: string;
  readonly personaId: string | null;
}

export interface GestaoQ01AgentFixture {
  readonly id: string;
  readonly name: string;
  readonly kind: GestaoQ01AgentKind;
  readonly ownerUserId: string;
  readonly databases: readonly string[];
  readonly technicalTokens: readonly string[];
  readonly online: boolean;
}

export interface GestaoQ01AdminTokenFixture {
  readonly label: "admin-global" | "admin-personal";
  readonly userId: string;
  readonly scope: "global" | "personal";
}

const password = "fixture-q01-Password1";

export const GESTAO_Q01_USERS = {
  cadastroManager: {
    id: "a1111111-1111-4111-8111-111111111101",
    email: "gestor.cadastro@gestao-q01.test",
    password,
    displayName: "Gestor Cadastro",
    role: "cadastro-manager",
    hasClient: true,
    hasPersona: false,
  },
  agentOwner: {
    id: "a1111111-1111-4111-8111-111111111102",
    email: "dono.agente@gestao-q01.test",
    password,
    displayName: "Dono Agente",
    role: "agent-owner",
    hasClient: false,
    hasPersona: false,
  },
  admin: {
    id: "a1111111-1111-4111-8111-111111111103",
    email: "admin.gestao@gestao-q01.test",
    password,
    displayName: "Admin Gestão",
    role: "admin",
    hasClient: false,
    hasPersona: false,
  },
  foreignOwner: {
    id: "a1111111-1111-4111-8111-111111111104",
    email: "dono.alheio@gestao-q01.test",
    password,
    displayName: "Dono Alheio",
    role: "foreign-owner",
    hasClient: false,
    hasPersona: false,
  },
  ownerWithoutClient: {
    id: "a1111111-1111-4111-8111-111111111105",
    email: "dono.sem.client@gestao-q01.test",
    password,
    displayName: "Dono Sem Client",
    role: "owner-without-client",
    hasClient: false,
    hasPersona: false,
  },
} as const satisfies Record<string, GestaoQ01UserFixture>;

export const GESTAO_Q01_PERSONA_MATRIZ_ID = "p1111111-1111-4111-8111-111111111001";

export const GESTAO_Q01_CLIENTS = {
  matriz: {
    id: "c1111111-1111-4111-8111-111111111201",
    slug: "matriz",
    name: "Matriz",
    email: "matriz@gestao-q01.test",
    password,
    status: "active",
    ownerUserId: GESTAO_Q01_USERS.cadastroManager.id,
    personaId: GESTAO_Q01_PERSONA_MATRIZ_ID,
  },
  filialSul: {
    id: "c1111111-1111-4111-8111-111111111202",
    slug: "filial-sul",
    name: "Filial Sul",
    email: "filial.sul@gestao-q01.test",
    password,
    status: "active",
    ownerUserId: GESTAO_Q01_USERS.cadastroManager.id,
    personaId: null,
  },
  filialNorte: {
    id: "c1111111-1111-4111-8111-111111111203",
    slug: "filial-norte",
    name: "Filial Norte",
    email: "filial.norte@gestao-q01.test",
    password,
    status: "active",
    ownerUserId: GESTAO_Q01_USERS.cadastroManager.id,
    personaId: null,
  },
  pending: {
    id: "c1111111-1111-4111-8111-111111111204",
    slug: "pendente",
    name: "Filial Sul",
    email: "filial.sul.pendente@gestao-q01.test",
    password,
    status: "pending",
    ownerUserId: GESTAO_Q01_USERS.cadastroManager.id,
    personaId: null,
  },
  blocked: {
    id: "c1111111-1111-4111-8111-111111111205",
    slug: "bloqueado",
    name: "Filial Norte",
    email: "filial.norte.bloqueado@gestao-q01.test",
    password,
    status: "blocked",
    ownerUserId: GESTAO_Q01_USERS.cadastroManager.id,
    personaId: null,
  },
} as const satisfies Record<string, GestaoQ01ClientFixture>;

export const GESTAO_Q01_AGENTS = {
  vendasOwned: {
    id: "e1111111-1111-4111-8111-111111111301",
    name: "Vendas",
    kind: "owned-two-databases",
    ownerUserId: GESTAO_Q01_USERS.agentOwner.id,
    databases: ["vendas_sul_q01_test", "vendas_norte_q01_test"],
    technicalTokens: ["q01-token-vendas-sul", "q01-token-vendas-norte"],
    online: true,
  },
  vendasForeign: {
    id: "e1111111-1111-4111-8111-111111111302",
    name: "Vendas",
    kind: "foreign",
    ownerUserId: GESTAO_Q01_USERS.foreignOwner.id,
    databases: ["vendas_alheio_q01_test"],
    technicalTokens: ["q01-token-vendas-alheio"],
    online: true,
  },
  vendasOffline: {
    id: "e1111111-1111-4111-8111-111111111303",
    name: "Vendas",
    kind: "offline",
    ownerUserId: GESTAO_Q01_USERS.agentOwner.id,
    databases: ["vendas_offline_q01_test"],
    technicalTokens: ["q01-token-vendas-offline"],
    online: false,
  },
} as const satisfies Record<string, GestaoQ01AgentFixture>;

export const GESTAO_Q01_ADMIN_TOKENS = {
  global: {
    label: "admin-global",
    userId: GESTAO_Q01_USERS.admin.id,
    scope: "global",
  },
  personal: {
    label: "admin-personal",
    userId: GESTAO_Q01_USERS.admin.id,
    scope: "personal",
  },
} as const satisfies Record<string, GestaoQ01AdminTokenFixture>;

export const GESTAO_Q01_BROWSER_PROFILES: readonly GestaoQ01BrowserProfile[] = ["client", "gestao"];

export const GESTAO_Q01_HOLDERS = {
  personaResponsible: GESTAO_Q01_CLIENTS.matriz,
  sourceHolder: GESTAO_Q01_CLIENTS.filialSul,
  agentOwner: GESTAO_Q01_USERS.agentOwner,
  cadastroManager: GESTAO_Q01_USERS.cadastroManager,
} as const;

export const listGestaoQ01Users = (): readonly GestaoQ01UserFixture[] =>
  Object.values(GESTAO_Q01_USERS);

export const listGestaoQ01Clients = (): readonly GestaoQ01ClientFixture[] =>
  Object.values(GESTAO_Q01_CLIENTS);

export const listGestaoQ01Agents = (): readonly GestaoQ01AgentFixture[] =>
  Object.values(GESTAO_Q01_AGENTS);

export const similarNamedAgents = (): readonly GestaoQ01AgentFixture[] =>
  listGestaoQ01Agents().filter((agent) => agent.name === "Vendas");
