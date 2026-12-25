import { z } from "zod";
import { directoryChange } from "./gestao-admin-directory.js";
import {
  directoryActions,
  directoryAction,
  directoryDescriptor,
} from "./gestao-directory-tools.js";

export const globalActions = [
  "consultar_catalogo_global",
  "listar_agentes_de_usuario",
  "preparar_status_usuario",
  "preparar_desativacao_agente",
  "consultar_metricas_do_hub",
  ...directoryActions,
] as const;
export const globalAction = (name: string): boolean => globalActions.some((a) => a === name);
export const globalCounters = z.object({
  counters: z.object({
    loginBlockedTotal: z.int().nonnegative(),
    refreshBlockedTotal: z.int().nonnegative(),
    socketBlockedTotal: z.int().nonnegative(),
    adminUserStatusSetTotal: z.int().nonnegative(),
  }),
});
export const globalAgent = z.object({
  agentId: z.uuid(),
  name: z.string().max(256),
  status: z.enum(["active", "inactive"]),
});
export const globalAgentImpact = globalAgent.extend({
  profileVersion: z.int().nonnegative(),
  updatedAt: z.iso.datetime(),
  links: z.int().nonnegative(),
});
const userStatus = z.enum(["active", "pending", "rejected", "blocked"]);
export const globalUserImpact = z.object({
  userId: z.uuid(),
  role: z.enum(["admin", "user"]),
  authorityVersion: z.int().positive(),
  status: userStatus,
  blockedFromStatus: userStatus.nullable(),
});
export const legacyGlobalChange = z.union([
  z.strictObject({ agentId: z.uuid() }),
  z.strictObject({ userId: z.uuid(), status: z.enum(["active", "blocked"]) }),
]);
export const globalChange = z.union([legacyGlobalChange, directoryChange]);
export type GlobalChange = z.infer<typeof globalChange>;
export function adminImpact(
  change: z.infer<typeof legacyGlobalChange>,
  raw: unknown,
): z.infer<typeof globalAgentImpact> | z.infer<typeof globalUserImpact> {
  if ("agentId" in change)
    return globalAgentImpact
      .extend({ agentId: z.literal(change.agentId), status: z.literal("active") })
      .parse(raw);
  return globalUserImpact
    .extend({ userId: z.literal(change.userId) })
    .refine((user) =>
      change.status === "active"
        ? user.status === "blocked" && user.blockedFromStatus === "active"
        : user.status !== "blocked",
    )
    .parse(raw);
}
export type AdminQuery =
  | { kind: "verify" | "catalog" | "metrics" }
  | { kind: "userAgents" | "user"; userId: string }
  | { kind: "agent"; agentId: string };
export function globalDescriptors(
  actions: readonly string[],
): { name: string; description: string; inputSchema: Record<string, unknown> }[] {
  const uuid = { type: "string", format: "uuid" };
  return globalActions
    .filter((a) => actions.includes(a))
    .map((name) => {
      if (directoryAction(name)) return directoryDescriptor(name);
      const properties: Record<string, unknown> = {};
      if (name === "listar_agentes_de_usuario" || name === "preparar_status_usuario")
        properties.userId = uuid;
      if (name === "preparar_status_usuario")
        properties.status = { type: "string", enum: ["active", "blocked"] };
      if (name === "preparar_desativacao_agente") properties.agentId = uuid;
      const description = {
        consultar_catalogo_global:
          "Lista os agentes explicitamente autorizados no catálogo global.",
        listar_agentes_de_usuario:
          "Lista os agentes autorizados pertencentes ao usuário informado.",
        preparar_status_usuario:
          "Prepara bloqueio ou reativação para revisão humana na Administração global. Entregue o código ao administrador. Não altera o usuário.",
        preparar_desativacao_agente:
          "Prepara inativação lógica para revisão humana na Administração global. Entregue o código ao administrador. Não executa a mudança.",
        consultar_metricas_do_hub:
          "Resumo de contadores de autenticação na instância atual, sem dados pessoais.",
      }[name];
      return {
        name,
        description,
        inputSchema: {
          type: "object",
          properties,
          required: Object.keys(properties),
          additionalProperties: false,
        },
      };
    });
}
