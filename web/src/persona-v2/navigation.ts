import { createRouter, createWebHashHistory } from "vue-router";
import type { LoginProfile } from "./gestao/types";

export const consoleAreas = [
  { id: "personas", label: "Personas" },
  { id: "overview", label: "Visão geral" },
  { id: "sources", label: "Bases" },
  { id: "knowledge", label: "Conhecimento" },
  { id: "training", label: "Treinamentos" },
  { id: "tokens", label: "Tokens e conexões" },
  { id: "queries", label: "Consultas" },
  { id: "operations", label: "Operações" },
  { id: "history", label: "Histórico" },
  { id: "integrations", label: "Integrações" },
  { id: "catalog", label: "Catálogo compartilhado" },
  { id: "accounts", label: "Minhas contas" },
  { id: "agents", label: "Agentes e solicitações" },
  { id: "inbox", label: "Solicitações" },
  { id: "gestao-global", label: "Administração global" },
  { id: "gestao-profile", label: "Meu perfil" },
] as const;
export type ConsoleArea = (typeof consoleAreas)[number]["id"];
export const publicConsoleRoutes = ["public-review"] as const;
export type PublicConsoleRoute = (typeof publicConsoleRoutes)[number];

export const consoleGroups: readonly { label: string; areas: readonly ConsoleArea[] }[] = [
  { label: "Início", areas: ["personas", "overview"] },
  { label: "Configuração", areas: ["sources", "integrations"] },
  { label: "Treinamento", areas: ["knowledge", "training", "catalog"] },
  { label: "Acesso", areas: ["tokens"] },
  { label: "Uso", areas: ["queries", "operations", "history"] },
];

export const clientGestaoGroups: readonly { label: string; areas: readonly ConsoleArea[] }[] = [
  { label: "Conta", areas: ["accounts", "agents", "gestao-profile"] },
];

export const managementGroups: readonly { label: string; areas: readonly ConsoleArea[] }[] = [
  { label: "Gestão", areas: ["inbox", "tokens", "gestao-profile"] },
];

export function navigationGroupsFor(
  profile: LoginProfile | null,
  ownerTokens = false,
  administrator = false,
): readonly { label: string; areas: readonly ConsoleArea[] }[] {
  if (profile === "management") {
    return managementGroups.map((group) => ({
      ...group,
      areas: group.areas.flatMap((area): ConsoleArea[] => {
        if (area === "inbox" && administrator) return [area, "gestao-global"];
        return area === "tokens" && !ownerTokens ? [] : [area];
      }),
    }));
  }
  if (profile === "client") {
    return [...clientGestaoGroups, ...consoleGroups];
  }
  return consoleGroups;
}

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/personas" },
    ...consoleAreas.map(({ id }) => ({
      path: `/${id}`,
      name: id,
      component: { render: () => null },
    })),
    {
      path: "/revisao-acesso",
      name: "public-review",
      component: { render: () => null },
    },
    { path: "/:pathMatch(.*)*", redirect: "/personas" },
  ],
});
