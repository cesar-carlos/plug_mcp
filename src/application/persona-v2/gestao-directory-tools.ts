import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  directoryChange,
  inspectDirectory,
  type DirectoryChange,
  type DirectoryImpact,
  type DirectoryPage,
  type DirectoryQuery,
} from "./gestao-admin-directory.js";

export const directoryActions = [
  "consultar_diretorio_global",
  "consultar_auditoria_global",
  "listar_dispositivos_globais",
  "preparar_revogacao_dispositivo",
  "preparar_reativacao_agente",
  "preparar_transferencia_agente",
  "preparar_decisao_cadastro",
] as const;
type Action = (typeof directoryActions)[number];
export function directoryAction(name: string): name is Action {
  return directoryActions.some((a) => a === name);
}
const preparations = {
  registration: "preparar_decisao_cadastro",
  transfer: "preparar_transferencia_agente",
  reactivate: "preparar_reativacao_agente",
  revokeDevice: "preparar_revogacao_dispositivo",
} as const;
export const directoryPreparation = (name: string): boolean =>
  Object.values(preparations).some((a) => a === name);
export function directoryDependency(name: string): Action | undefined {
  if (!directoryPreparation(name)) return undefined;
  return name === preparations.revokeDevice
    ? "listar_dispositivos_globais"
    : "consultar_diretorio_global";
}
export const validDirectoryActions = (actions: readonly string[]): boolean =>
  actions.every((name) => {
    const dependency = directoryDependency(name);
    return !dependency || actions.includes(dependency);
  });
const paging = {
  page: z.int().min(1).max(10000).default(1),
  pageSize: z.int().min(1).max(100).default(20),
  search: z.uuid().optional().describe("Identificador exato. Não envie e-mails ou credenciais."),
};
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const schemas = {
  consultar_diretorio_global: z.strictObject({
    ...paging,
    kind: z.enum(["agents", "users", "clients", "registrations"]),
  }),
  consultar_auditoria_global: z.strictObject(paging),
  listar_dispositivos_globais: z.strictObject(paging),
  preparar_decisao_cadastro: z.strictObject({
    userId: z.uuid(),
    decision: z.enum(["approve", "reject"]),
    revision,
  }),
  preparar_reativacao_agente: z.strictObject({ agentId: z.uuid(), revision }),
  preparar_transferencia_agente: z.strictObject({
    agentId: z.uuid(),
    newOwnerId: z.uuid(),
    revision,
  }),
  preparar_revogacao_dispositivo: z.strictObject({
    installationId: z.uuid(),
    clientId: z.uuid(),
    revision: z.iso.datetime({ precision: 3 }),
  }),
};
export const directoryLabels = {
  consultar_diretorio_global:
    "Consultar usuários, clientes, cadastros pendentes e agentes selecionados",
  consultar_auditoria_global: "Consultar metadados da auditoria global",
  listar_dispositivos_globais: "Listar inscrições de avisos de todos os clientes",
  preparar_decisao_cadastro: "Preparar aprovação ou recusa de cadastro pendente de usuário",
  preparar_reativacao_agente: "Preparar reativação de agente inativo e desconectado",
  preparar_transferencia_agente:
    "Preparar transferência de agente inativo, com revogação dos vínculos",
  preparar_revogacao_dispositivo:
    "Preparar revogação da inscrição de avisos e cancelamento das entregas pendentes",
};
const guidance: Record<Action, string> = {
  consultar_diretorio_global:
    "Use kind=registrations para pendências, users para titulares, clients para clientes ou agents para agentes. Identifique o alvo pelo ID, sem deduzir nomes.",
  consultar_auditoria_global:
    "Filtre pelo ID do autor, do agente ou do pedido. A revisão indica a data do evento.",
  listar_dispositivos_globais:
    "Filtre pelo ID da instalação ou do cliente. Use installationId, clientId e revision da mesma inscrição.",
  preparar_decisao_cadastro:
    "Consulte consultar_diretorio_global com kind=registrations. Use id como userId e copie revision. Confirme a escolha de approve ou reject.",
  preparar_reativacao_agente:
    "Consulte consultar_diretorio_global com kind=agents. Use id como agentId e copie revision. O titular deve estar ativo.",
  preparar_transferencia_agente:
    "Em consultar_diretorio_global, use agentId e revision de agents e o id de outro usuário ativo de users como newOwnerId. O agente deve estar desconectado e continuará inativo.",
  preparar_revogacao_dispositivo:
    "Copie installationId, clientId e revision da mesma inscrição em listar_dispositivos_globais.",
};
export function directoryDescriptor(name: Action): {
  name: Action;
  description: string;
  inputSchema: Record<string, unknown>;
} {
  return {
    name,
    description:
      directoryLabels[name] +
      ". " +
      guidance[name] +
      " Exige autorização temporária em Tokens e conexões → Tokens cadastrados." +
      (directoryPreparation(name)
        ? " Entregue o código para revisão em Administração global na mesma sessão. A IA não executa a alteração."
        : " A busca aceita apenas UUID. Siga nextPage mesmo em páginas vazias até encontrar o alvo ou chegar a null."),
    inputSchema: z.toJSONSchema(schemas[name], { io: "input", target: "draft-7" }),
  };
}
export function parseDirectoryChange(name: Action, raw: unknown): DirectoryChange {
  const kind = Object.entries(preparations).find(([, action]) => action === name)?.[0];
  return directoryChange.parse({ ...schemas[name].parse(raw), kind });
}
interface Reference {
  userId: string;
  tokenId: string;
  version: number;
}
type Scope = Reference & {
  actions: readonly string[];
  context: { grant: { agentIds: readonly string[] } };
};
export type DirectoryReader = (query: DirectoryQuery) => Promise<DirectoryPage>;
export type DirectoryPermission = Reference & {
  id: string;
  sessionId: string;
  until: number;
  read: DirectoryReader;
  validate: () => Promise<void>;
};
const denied = () =>
  new PersonaV2Error(
    "AUTHORIZATION_DENIED",
    "Autorize a consulta administrativa em Tokens e conexões.",
  );

export class DirectoryConsentRequired extends PersonaV2Error {
  constructor() {
    super(
      "AUTHORIZATION_DENIED",
      "Em Tokens e conexões → Tokens cadastrados, selecione Autorizar IA nesta sessão para este token.",
    );
  }
}

/** Browser opt-in for Hub endpoints that only accept an active human Admin.
 * Never persist an Admin credential or reuse it across tokens or versions.
 */
export class DirectoryPermissions {
  private readonly entries = new Map<string, DirectoryPermission>();
  private cleanup?: NodeJS.Timeout;
  constructor(private readonly now: () => Date) {}
  private prune(): void {
    const now = this.now().getTime();
    for (const [key, value] of this.entries) if (value.until <= now) this.entries.delete(key);
    if (this.entries.size === 0 && this.cleanup) {
      clearInterval(this.cleanup);
      this.cleanup = undefined;
    }
  }
  enable(permission: DirectoryPermission): void {
    this.prune();
    if (
      permission.until <= this.now().getTime() ||
      (this.entries.size >= 1000 && !this.entries.has(permission.tokenId))
    )
      throw denied();
    this.entries.set(permission.tokenId, permission);
    this.cleanup ??= setInterval(() => this.prune(), 60_000).unref();
  }
  disable(tokenId: string): void {
    this.entries.delete(tokenId);
  }
  active(ref: Reference): DirectoryPermission | undefined {
    const entry = this.entries.get(ref.tokenId);
    if (
      entry?.userId !== ref.userId ||
      entry.version !== ref.version ||
      entry.until <= this.now().getTime()
    )
      return;
    return entry;
  }
  require(ref: Reference): DirectoryPermission {
    const permission = this.active(ref);
    if (!permission) throw new DirectoryConsentRequired();
    return permission;
  }
  async recheck(permission: DirectoryPermission): Promise<void> {
    await permission.validate();
    if (this.active(permission) !== permission) throw denied();
  }
}

export async function inspectDirectoryTool(
  scope: Scope,
  change: DirectoryChange,
  permission: DirectoryPermission,
): Promise<{ impact: DirectoryImpact; consent: string }> {
  if (
    !scope.actions.includes(preparations[change.kind]) ||
    ("agentId" in change && !scope.context.grant.agentIds.includes(change.agentId)) ||
    ("userId" in change && change.userId === scope.userId)
  )
    throw denied();
  const impact = await inspectDirectory(change, permission.read);
  return { impact, consent: permission.id };
}

export async function directoryResult(
  scope: Scope,
  name: Action,
  raw: unknown,
  read: DirectoryReader,
): Promise<{
  items: Record<string, string | undefined>[];
  page: number;
  pageSize: number;
  nextPage: number | null;
}> {
  const query: DirectoryQuery =
    name === "consultar_diretorio_global"
      ? schemas.consultar_diretorio_global.parse(raw)
      : {
          ...schemas.consultar_auditoria_global.parse(raw ?? {}),
          kind: name === "consultar_auditoria_global" ? "audit" : "devices",
        };
  const allowed = scope.context.grant.agentIds;
  if (query.kind === "agents" && query.search && !allowed.includes(query.search)) throw denied();
  const page = await read(query);
  const items = page.items.flatMap((item) => {
    const agentId = query.kind === "agents" ? item.id : item.agentId;
    if (agentId && !allowed.includes(agentId)) return [];
    // User and Client labels contain e-mail addresses. Never project the original rows.
    return [
      {
        id: item.id,
        revision: item.revision,
        status: item.status,
        ...(agentId ? { agentId } : {}),
        ...(item.ownerId ? { ownerId: item.ownerId } : {}),
        ...(query.kind === "devices" ? { installationId: item.id, clientId: item.ownerId } : {}),
        ...(query.kind === "audit" && /^[a-z0-9_.:-]{1,120}$/i.test(item.label)
          ? { eventType: item.label }
          : {}),
      },
    ];
  });
  return {
    items,
    page: query.page,
    pageSize: query.pageSize,
    nextPage:
      query.page < 10000 && query.page * query.pageSize < page.total ? query.page + 1 : null,
  };
}
