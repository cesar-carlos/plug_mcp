export type DirectoryKind = "users" | "clients" | "agents" | "registrations" | "audit" | "devices";
export interface DirectoryRow {
  id: string;
  label: string;
  status: string;
  revision: string;
  ownerId?: string;
  agentId?: string;
}
export interface DirectoryPage {
  items: DirectoryRow[];
  page: number;
  pageSize: number;
  total: number;
}
export type DirectoryChange =
  | { kind: "registration"; userId: string; decision: "approve" | "reject"; revision: string }
  | { kind: "transfer"; agentId: string; newOwnerId: string; revision: string }
  | { kind: "reactivate"; agentId: string; revision: string }
  | { kind: "revokeDevice"; clientId: string; installationId: string; revision: string };
export type GlobalChange =
  DirectoryChange | { agentId: string } | { userId: string; status: "blocked" | "active" };
export interface GlobalPreview {
  ticket: string;
  expiresAt: string;
  change: GlobalChange;
  impact: {
    name?: string;
    role?: string;
    links?: number;
    status?: string;
    target?: DirectoryRow;
    newOwner?: DirectoryRow;
  };
}
export function checkPreview(data: GlobalPreview, request: GlobalChange | { review: string }) {
  const { change, impact } = data;
  if (
    !("review" in request) &&
    (Object.keys(request).length !== Object.keys(change).length ||
      Object.entries(request).some(([key, value]) => Reflect.get(change, key) !== value))
  )
    throw new Error("A proposta mudou. Consulte o cadastro novamente.");
  if ("kind" in change) {
    const id =
      change.kind === "registration"
        ? change.userId
        : change.kind === "revokeDevice"
          ? change.installationId
          : change.agentId;
    if (
      !id ||
      !change.revision ||
      impact.target?.id !== id ||
      impact.target.revision !== change.revision ||
      (change.kind === "registration" &&
        (impact.target.status !== "pending" || !["approve", "reject"].includes(change.decision))) ||
      ((change.kind === "transfer" || change.kind === "reactivate") &&
        (impact.target.status !== "inactive" || !impact.target.ownerId)) ||
      (change.kind === "transfer" &&
        (!change.newOwnerId ||
          impact.newOwner?.id !== change.newOwnerId ||
          impact.newOwner.status !== "active" ||
          impact.target.ownerId === change.newOwnerId)) ||
      (change.kind === "revokeDevice" &&
        (impact.target.status !== "subscribed" ||
          !change.clientId ||
          impact.target.ownerId !== change.clientId)) ||
      !["registration", "transfer", "reactivate", "revokeDevice"].includes(change.kind)
    )
      throw new Error("Confirmação indisponível para este cadastro.");
  }
  if (!(Date.parse(data.expiresAt) > Date.now())) throw new Error("Confirmação expirada.");
  return data;
}

export function directoryQuery(kind: DirectoryKind, page: number, search: string) {
  const route = kind === "audit" ? "auditoria" : kind === "devices" ? "dispositivos" : "diretorio";
  const params = new URLSearchParams();
  if (route === "diretorio") params.set("kind", kind);
  params.set("page", String(page));
  params.set("pageSize", "20");
  if (search.trim()) params.set("search", search.trim());
  return "/api/gestao/global/" + route + "?" + params.toString();
}
