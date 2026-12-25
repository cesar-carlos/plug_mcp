import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

const revision = z.string().regex(/^[0-9a-f]{64}$/);
const timestamp = z.iso.datetime({ precision: 3 });
const identifier = z.string().min(1).max(256);
const accountStatus = z.enum(["pending", "active", "rejected", "blocked"]);
const pageSize = z.int().min(1).max(100);
const page = z.int().min(1).max(1000000);
const activityPage = page.max(10000);
const paging = { page: page.default(1), pageSize: pageSize.default(20) };
const activityPaging = { ...paging, page: activityPage.default(1) };

export const directoryKind = z.enum(["users", "clients", "agents", "registrations"]);
export const directoryQuery = z.discriminatedUnion("kind", [
  z.strictObject({ ...paging, kind: directoryKind, search: z.string().trim().max(100).optional() }),
  z.strictObject({
    ...activityPaging,
    kind: z.literal("audit"),
    search: z.string().trim().min(1).max(120).optional(),
  }),
  z.strictObject({ ...activityPaging, kind: z.literal("devices"), search: z.uuid().optional() }),
]);
export type DirectoryQuery = z.infer<typeof directoryQuery>;

export const directoryChange = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("registration"),
    userId: z.uuid(),
    decision: z.enum(["approve", "reject"]),
    revision,
  }),
  z.strictObject({
    kind: z.literal("transfer"),
    agentId: z.uuid(),
    newOwnerId: z.uuid(),
    revision,
  }),
  z.strictObject({ kind: z.literal("reactivate"), agentId: z.uuid(), revision }),
  z.strictObject({
    kind: z.literal("revokeDevice"),
    installationId: z.uuid(),
    clientId: z.uuid(),
    revision: timestamp,
  }),
]);
export type DirectoryChange = z.infer<typeof directoryChange>;

// Project the documented metadata only, including for audit events and push subscriptions.
const account = z.object({
  id: z.uuid(),
  label: z.string().max(320),
  status: accountStatus,
  revision,
});
const rowByKind = {
  users: account,
  clients: account.extend({ ownerId: z.uuid() }),
  registrations: account.extend({ status: z.literal("pending") }),
  agents: account.extend({ status: z.enum(["active", "inactive"]), ownerId: z.uuid().optional() }),
  audit: z.object({
    id: identifier,
    label: z.string().min(1).max(120),
    status: z.string().min(1).max(40),
    revision: timestamp,
    ownerId: identifier.optional(),
    agentId: identifier.optional(),
  }),
  devices: z
    .object({
      id: z.uuid(),
      label: z.uuid(),
      status: z.literal("subscribed"),
      ownerId: z.uuid(),
      revision: timestamp,
    })
    .refine((row) => row.label === row.ownerId),
};
export const directoryRow = z.object({
  id: identifier,
  label: z.string().max(320),
  status: z.string().min(1).max(40),
  revision: z.union([revision, timestamp]),
  ownerId: identifier.optional(),
  agentId: identifier.optional(),
});
export type DirectoryRow = z.infer<typeof directoryRow>;
export const directoryPage = z.object({
  items: z.array(directoryRow).max(100),
  page,
  pageSize,
  total: z.int().nonnegative(),
});
export type DirectoryPage = z.infer<typeof directoryPage>;
export interface DirectoryImpact {
  target: DirectoryRow;
  newOwner?: DirectoryRow;
}

export async function readDirectory(
  input: DirectoryQuery,
  get: (path: string) => Promise<unknown>,
): Promise<DirectoryPage> {
  const query = directoryQuery.parse(input);
  const { kind, search } = query;
  const params = new URLSearchParams({
    page: String(query.page),
    pageSize: String(query.pageSize),
    ...(search ? { search } : {}),
  });
  const activity = kind === "audit" || kind === "devices";
  if (!activity) params.set("kind", kind);
  const path = activity ? "/admin/activity/" + kind : "/admin/directory";
  const raw = await get(path + "?" + params.toString());
  const result = z.object({ success: z.literal(true), data: directoryPage }).safeParse(raw);
  if (result.success) {
    const data = result.data.data;
    const items = z.array(rowByKind[kind]).safeParse(data.items);
    if (
      items.success &&
      data.page === query.page &&
      data.pageSize === query.pageSize &&
      items.data.length <= Math.min(query.pageSize, data.total) &&
      new Set(items.data.map((row) => row.id)).size === items.data.length
    )
      return { ...data, items: items.data };
  }
  throw new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Resposta administrativa indisponível.");
}

export async function inspectDirectory(
  change: DirectoryChange,
  read: (query: DirectoryQuery) => Promise<DirectoryPage>,
): Promise<DirectoryImpact> {
  const denied = () =>
    new PersonaV2Error("AUTHORIZATION_DENIED", "Confira o estado atual do cadastro.");
  async function exact(kind: "users" | "registrations" | "agents" | "devices", id: string) {
    const result = await read({ kind, search: id, page: 1, pageSize: 20 });
    // The Hub also searches names, e-mail or Client ID. Never trust the first match.
    const matches = result.items.filter((item) => item.id === id);
    const target = matches[0];
    if (!target || matches.length !== 1) throw denied();
    return target;
  }
  if (change.kind === "registration") {
    const target = await exact("registrations", change.userId);
    if (target.status !== "pending" || target.revision !== change.revision) throw denied();
    return { target };
  }
  if (change.kind === "revokeDevice") {
    const target = await exact("devices", change.installationId);
    if (
      target.status !== "subscribed" ||
      target.ownerId !== change.clientId ||
      target.revision !== change.revision
    )
      throw denied();
    return { target };
  }
  const target = await exact("agents", change.agentId);
  if (!target.ownerId || target.status !== "inactive" || target.revision !== change.revision)
    throw denied();
  if (change.kind === "transfer" && target.ownerId === change.newOwnerId) throw denied();
  const owner = await exact(
    "users",
    change.kind === "transfer" ? change.newOwnerId : target.ownerId,
  );
  if (owner.status !== "active") throw denied();
  return change.kind === "transfer" ? { target, newOwner: owner } : { target };
}

export function directoryWrite(change: DirectoryChange): {
  path: string;
  body: Record<string, string>;
} {
  const { revision } = change;
  switch (change.kind) {
    case "registration":
      return {
        path: "/admin/registrations/" + change.userId + "/decision",
        body: { revision, decision: change.decision },
      };
    case "transfer":
      return {
        path: "/admin/agents/" + change.agentId + "/transfer",
        body: { revision, newOwnerId: change.newOwnerId },
      };
    case "reactivate":
      return { path: "/admin/agents/" + change.agentId + "/reactivate", body: { revision } };
    case "revokeDevice":
      return {
        path: "/admin/activity/devices/" + change.installationId + "/revoke",
        body: { revision, clientId: change.clientId },
      };
  }
}
