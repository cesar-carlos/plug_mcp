import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import type {
  DirectoryChange,
  DirectoryRow,
} from "../../../src/application/persona-v2/gestao-admin-directory.js";
import type { OwnerReadTokens } from "../../../src/application/persona-v2/gestao-owner-read-tokens.js";
import type { GestaoWebSessions } from "../../../src/application/persona-v2/gestao-web-sessions.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { registerGlobalAdmin } from "../../../src/infrastructure/http/gestao-global-admin.js";

const adminId = randomUUID();
const sessionId = "a".repeat(43);
const revision = "c".repeat(64);
const timestamp = "2026-12-25T14:35:27.006Z";
const registration = {
  kind: "registration",
  userId: randomUUID(),
  decision: "approve",
  revision,
} as const;
const transfer = {
  kind: "transfer",
  agentId: randomUUID(),
  newOwnerId: randomUUID(),
  revision,
} as const;
const previousOwner = randomUUID();
const device = {
  kind: "revokeDevice",
  clientId: randomUUID(),
  installationId: randomUUID(),
  revision: timestamp,
} as const;

function fixture() {
  const actor = { userId: adminId, admin: true };
  const sessions = {
    readGestao: vi.fn(async () => actor),
    readAsOwner: async (_id: string, run: (access: string) => Promise<unknown>) => run("admin-jwt"),
  };
  const target = {
    id: transfer.agentId,
    label: "Base",
    status: "inactive",
    ownerId: previousOwner,
    revision,
  };
  const pending = {
    id: registration.userId,
    label: "user@example.test",
    status: "pending",
    revision,
  };
  const newOwner = {
    id: transfer.newOwnerId,
    label: "new@example.test",
    status: "active",
    revision,
  };
  const source = { id: previousOwner, label: "old@example.test", status: "active", revision };
  const subscription = {
    id: device.installationId,
    label: device.clientId,
    ownerId: device.clientId,
    status: "subscribed",
    revision: timestamp,
  };
  const rows: Record<string, DirectoryRow[]> = {
    agents: [target],
    users: [source, newOwner],
    registrations: [pending],
    clients: [
      {
        id: device.clientId,
        label: "client@example.test",
        ownerId: previousOwner,
        status: "active",
        revision,
      },
    ],
    devices: [subscription],
    audit: [
      {
        id: "event-1",
        label: "admin.pwa.revoked",
        status: "admin",
        agentId: "legacy-id",
        ownerId: adminId,
        revision: timestamp,
      },
    ],
  };
  const reads: URL[] = [];
  const writes: { path: string; body: unknown }[] = [];
  const respond = {
    post: (): Response => new Response(null, { status: 204 }),
    page: (data: unknown): Response =>
      Response.json({ success: true, data, requestId: "not-for-console" }),
  };
  const verifyGlobalReview = vi.fn(async (): Promise<DirectoryChange> => registration);
  const send = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input));
    const headers = new Headers(options?.headers);
    expect(url.origin).toBe("https://hub.test");
    expect(headers.get("authorization")).toBe("Bearer admin-jwt");
    expect(headers.get("x-mcp-origin")).toBe("https://mcp.test");
    expect(options?.redirect).toBe("error");
    if (options?.method === "POST") {
      writes.push({ path: url.pathname, body: JSON.parse(String(options.body)) as unknown });
      return respond.post();
    }
    expect(options?.method).toBe("GET");
    reads.push(url);
    const kind = url.searchParams.get("kind") ?? url.pathname.split("/").at(-1) ?? "";
    const items = rows[kind]?.map((row) => ({
      ...row,
      endpoint: "private",
      p256dh: "private",
      payloadJson: { details: "private" },
    }));
    return respond.page({
      items,
      page: Number(url.searchParams.get("page")),
      pageSize: Number(url.searchParams.get("pageSize")),
      total: items?.length,
    });
  });
  const app = express();
  app.use(express.json());
  registerGlobalAdmin(
    app,
    sessions as unknown as GestaoWebSessions,
    "https://hub.test",
    "https://mcp.test",
    false,
    new NodeCryptoAdapter("b".repeat(64), "initial"),
    { verifyGlobalReview } as unknown as OwnerReadTokens,
    undefined,
    send,
  );
  app.use(
    (
      _error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.sendStatus(403);
    },
  );
  const prefix = "/api/gestao/global/";
  const cookie = "persona_gestao=" + sessionId;
  const get = (path: string) =>
    request(app)
      .get(prefix + path)
      .set("Cookie", cookie);
  const preview = (change: Record<string, unknown>) =>
    request(app)
      .post(prefix + "previa")
      .set("Cookie", cookie)
      .send(change);
  const confirm = (ticket: string, id = sessionId) =>
    request(app)
      .post(prefix + "confirmar")
      .set("Cookie", "persona_gestao=" + id)
      .send({ ticket, confirmed: true });
  return {
    actor,
    sessions,
    reads,
    writes,
    respond,
    send,
    verifyGlobalReview,
    get,
    preview,
    confirm,
    rows,
    target,
    pending,
    newOwner,
    source,
    subscription,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("protege as três consultas, separa filtros e projeta as quatro listas sem chaves nem corpos de eventos", async () => {
  const { actor, get, rows, reads } = fixture();
  actor.admin = false;
  for (const path of ["diretorio?kind=users", "auditoria", "dispositivos"])
    await get(path).expect(403);
  expect(reads).toHaveLength(0);
  actor.admin = true;
  for (const kind of ["users", "clients", "agents", "registrations", "audit", "devices"]) {
    const activity = kind === "audit" || kind === "devices";
    const path =
      kind === "audit"
        ? "auditoria?"
        : kind === "devices"
          ? "dispositivos?"
          : "diretorio?kind=" + kind + "&";
    const search = kind === "devices" ? device.clientId : "a&kind=agents";
    const result = await get(
      path + "page=1&pageSize=10&search=" + encodeURIComponent(search),
    ).expect(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.body).toEqual({
      items: rows[kind],
      page: 1,
      pageSize: 10,
      total: rows[kind]?.length,
    });
    expect(result.text).not.toContain("private");
    const last = reads.at(-1);
    expect(last?.pathname).toBe("/api/v1/admin/" + (activity ? "activity/" + kind : "directory"));
    expect(last?.searchParams.get("kind")).toBe(activity ? null : kind);
    expect(last?.searchParams.get("search")).toBe(search);
  }
});

it("recusa consultas ambíguas, páginas fora do limite, metadados malformados e retorno de outra página", async () => {
  const { get, reads, respond, target } = fixture();
  for (const path of [
    "diretorio",
    "diretorio?kind=devices",
    "diretorio?kind=users&kind=agents",
    "diretorio?kind=users&page=1.5",
    "auditoria?page=10001",
    "auditoria?kind=users",
    "dispositivos?search=email",
    "dispositivos?pageSize=101",
  ])
    await get(path).expect(403);
  expect(reads).toHaveLength(0);
  for (const bad of [
    { success: false },
    { success: true, data: { items: [target], page: 2, pageSize: 20, total: 1 } },
    { success: true, data: { items: [target, target], page: 1, pageSize: 20, total: 2 } },
    {
      success: true,
      data: { items: [{ ...target, revision: timestamp }], page: 1, pageSize: 20, total: 1 },
    },
  ]) {
    respond.page = () => Response.json(bad);
    await get("diretorio?kind=agents").expect(403);
  }
});

it.each([
  [
    registration,
    "registrations/" + registration.userId + "/decision",
    { revision, decision: "approve" },
  ],
  [
    { ...registration, decision: "reject" },
    "registrations/" + registration.userId + "/decision",
    { revision, decision: "reject" },
  ],
  [
    transfer,
    "agents/" + transfer.agentId + "/transfer",
    { revision, newOwnerId: transfer.newOwnerId },
  ],
  [
    { kind: "reactivate", agentId: transfer.agentId, revision },
    "agents/" + transfer.agentId + "/reactivate",
    { revision },
  ],
  [
    device,
    "activity/devices/" + device.installationId + "/revoke",
    { revision: timestamp, clientId: device.clientId },
  ],
] as const)(
  "revisa e confirma somente uma vez a operação %o com CAS e HTTP 204",
  async (change, path, body) => {
    const { preview, confirm, reads, writes, newOwner } = fixture();
    const result = await preview(change).expect(200);
    expect(result.text).not.toContain("private");
    if (change.kind === "transfer") expect(result.body.impact.newOwner).toEqual(newOwner);
    expect(writes).toHaveLength(0);
    const ticket = result.body.ticket as string;
    await confirm(ticket, "b".repeat(43)).expect(403);
    const pair = await Promise.all([confirm(ticket), confirm(ticket)]);
    expect(pair.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(writes).toEqual([{ path: "/api/v1/admin/" + path, body }]);
    expect(reads).toHaveLength("agentId" in change ? 4 : 2);
    expect(reads.every((r) => r.searchParams.has("search"))).toBe(true);
  },
);

it("recusa autoaprovação, confusão de alvo, vínculo, elegibilidade e revisão entre prévia e decisão", async () => {
  const f = fixture();
  await f.preview({ ...registration, userId: adminId }).expect(403);
  expect(f.reads).toHaveLength(0);
  await f.preview({ ...registration, userId: randomUUID() }).expect(403);
  await f.preview({ ...transfer, newOwnerId: previousOwner }).expect(403);
  await f.preview({ ...device, clientId: randomUUID() }).expect(403);
  await f.preview({ ...device, revision: revision }).expect(403);
  const ticket = (await f.preview(registration).expect(200)).body.ticket as string;
  f.pending.revision = "1".repeat(64);
  await f.confirm(ticket).expect(403);
  f.source.status = "blocked";
  await f.preview({ kind: "reactivate", agentId: transfer.agentId, revision }).expect(403);
  const move = (await f.preview(transfer).expect(200)).body.ticket as string;
  f.newOwner.revision = "1".repeat(64);
  await f.confirm(move).expect(403);
  f.newOwner.status = "blocked";
  await f.preview(transfer).expect(403);
  f.target.status = "active";
  await f.preview(transfer).expect(403);
  const revoke = (await f.preview(device).expect(200)).body.ticket as string;
  f.subscription.revision = "2026-12-25T14:35:27.007Z";
  await f.confirm(revoke).expect(403);
  expect(f.writes).toHaveLength(0);
});

it("invalidar a seleção, perder o perfil ou expirar o prazo bloqueia a escrita", async () => {
  const f = fixture();
  const first = (await f.preview(device).expect(200)).body.ticket as string;
  const second = (await f.preview(transfer).expect(200)).body.ticket as string;
  await f.confirm(first).expect(403);
  f.actor.admin = false;
  await f.confirm(second).expect(403);
  f.actor.admin = true;
  const third = (await f.preview(transfer).expect(200)).body.ticket as string;
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 121000);
  await f.confirm(third).expect(403);
  expect(f.writes).toHaveLength(0);
});

it("revalida proposta da IA na sessão vinculada após a nova leitura e recusa mudança de intenção", async () => {
  const f = fixture();
  const first = (await f.preview({ review: "code" }).expect(200)).body.ticket as string;
  expect(f.verifyGlobalReview).toHaveBeenCalledWith(adminId, "code", undefined, sessionId);
  f.verifyGlobalReview.mockResolvedValueOnce({ ...registration, decision: "reject" });
  await f.confirm(first).expect(403);
  expect(f.verifyGlobalReview.mock.invocationCallOrder[1]).toBeGreaterThan(
    f.send.mock.invocationCallOrder[1] ?? 0,
  );
  const next = (await f.preview({ review: "code2" }).expect(200)).body.ticket as string;
  f.verifyGlobalReview.mockRejectedValueOnce(new Error("revoked"));
  await f.confirm(next).expect(403);
  expect(f.writes).toHaveLength(0);
});

it("não repete nem certifica operação após desconexão, revisão conflitante ou resposta inesperada", async () => {
  for (const post of [
    () => {
      throw new Error("private");
    },
    () => Response.json({ details: "private" }, { status: 409 }),
    () => Response.json({ success: true }),
  ]) {
    const f = fixture();
    f.respond.post = post;
    const ticket = (await f.preview(device).expect(200)).body.ticket as string;
    await f.confirm(ticket).expect(403);
    await f.confirm(ticket).expect(403);
    expect(f.writes).toHaveLength(1);
  }
});
