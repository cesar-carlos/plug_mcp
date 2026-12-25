import type { GestaoJson } from "./adapter";
import type { GestaoSession } from "./types";
import {
  checkPreview,
  directoryQuery,
  type DirectoryKind,
  type DirectoryPage,
  type GlobalChange,
  type GlobalPreview,
} from "./global-directory";
import { globalLabels, validOwnerActions } from "../owner-token-reduction";

export function availableServices(session: GestaoSession | null) {
  if (!session || session.actor.status !== "active" || !session.actor.id) return [];
  const allowed =
    session.profile === "client"
      ? ["F05", "F06"]
      : [
          "F01",
          "F02",
          "F03",
          "F04",
          "F07",
          "F08",
          "F10",
          ...(session.actor.kind === "user" && session.actor.role === "admin" ? ["F09"] : []),
        ];
  return allowed.filter((key) => session.capabilities?.includes(key));
}

export const validId = (id: string) =>
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id);
function requireId(id: string) {
  if (!validId(id)) throw new Error("Identificador inválido.");
  return id;
}

export function createServices(api: GestaoJson, session: GestaoSession) {
  function read<T>(key: string, path: string, body?: unknown): Promise<T> {
    if (!availableServices(session).includes(key))
      throw new Error("Esta opção não está disponível para o perfil atual.");
    return body === undefined ? api<T>(path) : api<T>(path, body);
  }
  return {
    async clients() {
      const { clients } = await read<{ clients: { id: string; name?: string; status: string }[] }>(
        "F01",
        "/api/gestao/clientes",
      );
      return clients.map(({ id, name, status }) => ({ id, name, status }));
    },
    async client(id: string) {
      const { client } = await read<{ client: { id: string; name: string; status: string } }>(
        "F01",
        "/api/gestao/clientes/" + requireId(id),
      );
      if (client.id !== id) throw new Error("Cliente divergente.");
      return { id, name: client.name, status: client.status };
    },
    async agent(id: string) {
      const { agent } = await read<{
        agent: {
          agentId: string;
          name: string;
          status: string;
          profileVersion: number;
          createdAt: string;
          updatedAt: string;
        };
      }>("F03", "/api/gestao/catalogo/" + requireId(id));
      if (agent.agentId !== id) throw new Error("Agente divergente.");
      return {
        agentId: id,
        name: agent.name,
        status: agent.status,
        profileVersion: agent.profileVersion,
        createdAt: agent.createdAt,
        updatedAt: agent.updatedAt,
      };
    },
    async approved(agentId: string) {
      const { clients } = await read<{ clients: { clientId: string; approved: boolean }[] }>(
        "F02",
        "/api/gestao/agentes/" + requireId(agentId) + "/clientes",
      );
      return clients.filter((item) => item.approved === true).map((item) => item.clientId);
    },
    catalog(search: string, page: number, status = "") {
      const query = new URLSearchParams({ scope: "personal", page: String(page), pageSize: "20" });
      if (search.trim()) query.set("search", search.trim());
      if (status) query.set("status", status);
      return read<{
        items: {
          agentId: string;
          name: string;
          status: string;
          connectionObservedOnThisInstance: boolean;
        }[];
        page: number;
        total: number;
        pageSize: number;
      }>("F03", "/api/gestao/catalogo?" + query.toString());
    },
    async diagnostics() {
      return Promise.all(
        (["ping", "live", "ready", "redis", "saude"] as const).map(async (route) => {
          try {
            const info = await read<{
              available: boolean;
              modules?: Record<string, { active: boolean; reason?: string }>;
            }>("F04", "/api/gestao/diagnostico/" + (route === "redis" ? "redis/modulos" : route));
            return { route, available: info.available === true, modules: info.modules };
          } catch {
            return { route, available: null };
          }
        }),
      );
    },
    async pushAvailable() {
      const key = await read<{ enabled: boolean; publicKey: string | null }>(
        "F05",
        "/api/admin/dispositivos/push-key",
      );
      return key.enabled === true && Boolean(key.publicKey);
    },
    async event(attemptId: string) {
      const result = await read<{ eventName: string; localRecipients: number }>(
        "F06",
        "/api/admin/eventos/conferir",
        { attemptId: requireId(attemptId) },
      );
      return { name: result.eventName, count: result.localRecipients };
    },
    async actions(agentId: string) {
      const { actions } = await read<{
        actions: { actionId: string; published: boolean; granted: boolean }[];
      }>("F07", "/api/gestao/acoes/catalogo", { agentId: requireId(agentId) });
      return actions
        .filter((item) => item.published === true && item.granted === true)
        .map((item) => item.actionId);
    },
    async receipt(operationId: string, fingerprint: string) {
      if (!/^[a-f0-9]{64}$/.test(fingerprint))
        throw new Error("Identificador de conteúdo inválido.");
      const result = await read<{ operationId: string; fingerprint: string; state: string }>(
        "F08",
        "/api/gestao/sql/operacao/comprovante",
        { operationId: requireId(operationId), fingerprint },
      );
      if (result.operationId !== operationId || result.fingerprint !== fingerprint)
        throw new Error("Comprovante divergente.");
      return result.state;
    },
    globalAgents(page: number, userId: string, search: string, status: string) {
      const path = userId
        ? "/api/gestao/usuarios/" + requireId(userId) + "/agentes"
        : "/api/gestao/global/agentes";
      const query = new URLSearchParams({
        page: String(page),
        ...(!userId && search ? { search } : {}),
        ...(!userId && status ? { status } : {}),
      });
      return read<{
        agents: { agentId: string; name: string; status: string }[];
        page: number;
        total: number;
      }>("F09", path + "?" + query.toString());
    },
    async globalDirectory(kind: DirectoryKind, page: number, search: string) {
      if (kind === "devices" && search.trim()) requireId(search.trim());
      const data = await read<DirectoryPage>("F09", directoryQuery(kind, page, search));
      if (data.page !== page || data.pageSize !== 20 || data.items.length > 20)
        throw new Error("Página divergente.");
      return data;
    },
    async globalPreview(body: GlobalChange | { review: string }) {
      const data = await read<GlobalPreview>("F09", "/api/gestao/global/previa", body);
      requireId(data.ticket);
      return checkPreview(data, body);
    },
    async globalConfirm(ticket: string) {
      const result = await read<{ confirmed: true }>("F09", "/api/gestao/global/confirmar", {
        ticket: requireId(ticket),
        confirmed: true,
      });
      if (result?.confirmed !== true) throw new Error("Confirmação não comprovada.");
      return result;
    },
    globalToken(name: string, actions: string[], agentIds: string[], expiresAt: string) {
      if (
        !actions.length ||
        !actions.every((action) => Object.hasOwn(globalLabels, action)) ||
        !validOwnerActions(actions) ||
        !agentIds.length ||
        agentIds.length > 100 ||
        new Set(agentIds).size !== agentIds.length ||
        !(Date.parse(expiresAt) > Date.now())
      )
        throw new Error("Confira as permissões, os agentes e a validade.");
      agentIds.forEach(requireId);
      return read<{ bearer: string }>("F09", "/api/gestao/tokens", {
        attemptId: crypto.randomUUID(),
        name,
        actions,
        agentIds,
        expiresAt,
      });
    },
    async metricsFile() {
      const { prometheus } = await read<{ prometheus: string }>(
        "F09",
        "/api/gestao/metricas/prometheus",
      );
      return new Blob([prometheus], { type: "text/plain;charset=utf-8" });
    },
    async metrics() {
      const { counters } = await read<{
        counters: {
          loginBlockedTotal: number;
          refreshBlockedTotal: number;
          socketBlockedTotal: number;
          adminUserStatusSetTotal: number;
        };
      }>("F09", "/api/gestao/metricas");
      return counters;
    },
    async installationVersion(agentId: string) {
      const row = await read<{ agentId: string; installationVersion: number }>(
        "F10",
        "/api/gestao/instalacao/" + requireId(agentId) + "/registro",
      );
      if (
        row.agentId !== agentId ||
        !Number.isSafeInteger(row.installationVersion) ||
        row.installationVersion < 0
      )
        throw new Error("Versão divergente.");
      return row.installationVersion;
    },
    async installation(agentId: string) {
      const row = await read<{ agentId: string; registered: boolean }>(
        "F10",
        "/api/gestao/instalacao/" + requireId(agentId) + "/registro",
      );
      if (row.agentId !== agentId || typeof row.registered !== "boolean")
        throw new Error("Registro divergente.");
      return row.registered;
    },
  };
}
export type Services = ReturnType<typeof createServices>;
