import { raw, type Express } from "express";
import { fileTypeFromBuffer } from "file-type";
import { z } from "zod";
import type { GestaoWebSessions } from "../../application/persona-v2/gestao-web-sessions.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import type { GestaoRestAdapter } from "../plug-server/gestao-rest.adapter.js";
import { GestaoOwnerReads } from "../plug-server/gestao-owner-reads.js";
import { clientRpc } from "../plug-server/gestao-client-rpc.js";
import { GestaoBrowserHub, unavailable } from "../plug-server/gestao-browser-hub.js";
import { profileCookieName, readOpaqueSessionId } from "./profile-cookies.js";
import type { ProfileTransportContext } from "./persona-v2-profile-transport.js";
import type { OwnerReadTokens } from "../../application/persona-v2/gestao-owner-read-tokens.js";
import type { OwnerClientChange } from "../../application/persona-v2/gestao-owner-clients.js";
const reviewCode = z.string().regex(/^[a-zA-Z0-9_-]{1,4096}$/);

const password = z.string().min(1).max(1024);
const change = z.strictObject({
  confirmed: z.literal(true),
  currentPassword: password,
  newPassword: password,
});
const mobile = z.string().trim().min(1).max(24).nullable();
const text = z.string().trim().min(1).max(120);
const editClient = z
  .strictObject({
    confirmed: z.literal(true),
    name: text.optional(),
    lastName: text.optional(),
    mobile: mobile.optional(),
    thumbnailUrl: z.null().optional(),
  })
  .refine((x) => Object.keys(x).length > 1);
const editOwner = z.strictObject({ confirmed: z.literal(true), celular: mobile });
const actions = z.strictObject({
  confirmed: z.literal(true),
  action: z.enum(["approve", "reject", "active", "blocked"]),
  reason: z.string().trim().max(500).optional(),
  review: reviewCode.optional(),
});
const token = z
  .string()
  .min(1)
  .max(512)
  .refine((t) => t.trim() !== "")
  .nullable();
const credentials = {
  confirmed: z.literal(true),
  agentId: z.uuid(),
  email: z.email().max(320),
  password,
};
const maintenance = z.discriminatedUnion("action", [
  z.strictObject({ ...credentials, action: z.literal("read") }),
  z.strictObject({ ...credentials, action: z.literal("write"), clientToken: token }),
  z.strictObject({
    confirmed: z.literal(true),
    action: z.literal("leave"),
    agentIds: z
      .array(z.uuid())
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
]);

function deny(): never {
  throw new PersonaV2Error("AUTHORIZATION_DENIED", "Confira a conta, o vínculo e o estado atual.");
}

export function registerBrowserAccounts(
  app: Express,
  ctx: ProfileTransportContext,
  gestao: GestaoWebSessions,
  auth: Pick<GestaoRestAdapter, "login" | "logout" | "profile" | "hubOrigin">,
  send: typeof fetch = fetch,
  rpc: typeof clientRpc = clientRpc,
  verify?: OwnerReadTokens["verifyClientReview"],
): void {
  const reads = new GestaoOwnerReads(auth.hubOrigin, send);
  const hub = new GestaoBrowserHub(auth.hubOrigin, send);
  const owner = (header?: string) =>
    readOpaqueSessionId(header, profileCookieName("gestao", ctx.secure));
  async function client(header: string | undefined, ref?: string) {
    const sid = ctx.readAdminSession(header);
    const account = await gestao.resolveAccount(
      sid,
      ref ?? (await gestao.listAdditional(sid)).ownerClientId,
    );
    if (!account?.active) return deny();
    const check = async () => {
      const who = await auth.profile("client", account.accessToken);
      const live = await gestao.resolveAccount(sid, account.accountRef);
      if (
        who.kind !== "client" ||
        !who.active ||
        who.clientId !== account.clientId ||
        !live?.active ||
        live.clientId !== account.clientId ||
        live.accessToken !== account.accessToken
      )
        return deny();
    };
    await check();
    return { check, access: account.accessToken, clientId: account.clientId };
  }
  app.get("/api/gestao/diagnostico/redis/modulos", async (req, res) => {
    const state = await gestao.readAsOwner(owner(req.get("cookie")), async () => {
      const { status, data } = await hub.call("/health/redis", "GET", undefined, undefined, [503]);
      const module = z.object({
        active: z.boolean(),
        reason: z.enum(["skipped", "circuit_open", "disconnected"]).optional(),
      });
      const { modules } = z
        .object({
          modules: z.object({
            adapter: module,
            socketRateLimit: module,
            restRateLimit: module,
            idempotency: module,
            agentEventStream: module,
          }),
        })
        .parse(data);
      return { available: status === 200, modules };
    });
    res.json(state);
  });
  app.post("/api/admin/contas/:accountRef/diagnostico", ctx.json, async (req, res) => {
    const { agentId, method } = z
      .strictObject({
        agentId: z.uuid(),
        method: z.enum(["rpc.discover", "agent.getHealth", "agent.getProfile"]),
      })
      .parse(req.body);
    const { access, check } = await client(
      req.get("cookie"),
      z
        .string()
        .regex(/^[\w-]{1,120}$/)
        .parse(req.params.accountRef),
    );
    const invoke = (name: string) => rpc(auth.hubOrigin, access, agentId, name, {});
    const discovered = z
      .object({ methods: z.array(z.object({ name: z.string() })) })
      .parse(await invoke("rpc.discover"));
    const methods = ["agent.getHealth", "agent.getProfile"].filter((name) =>
      discovered.methods.some((candidate) => candidate.name === name),
    );
    await check();
    if (method === "rpc.discover") {
      res.json({ methods });
      return;
    }
    if (!methods.includes(method)) return deny();
    const result = await invoke(method);
    const summary =
      method === "agent.getProfile"
        ? z
            .object({
              agent_id: z.literal(agentId),
              profile_version: z.int().nonnegative().optional(),
              updated_at: z.iso.datetime({ offset: true }).optional(),
            })
            .parse(result)
        : z
            .object({
              agent_id: z.literal(agentId).optional(),
              status: z
                .enum(["ok", "healthy", "degraded", "unhealthy", "error", "unknown"])
                .catch("unknown"),
              uptime_seconds: z.number().nonnegative().optional(),
            })
            .parse(result);
    await check();
    res.json(summary);
  });
  const pending = new Map<string, { userId: string; review: string; until: number }>();
  if (verify)
    app.post("/api/gestao/clientes/revisao", ctx.json, async (req, res) => {
      const { review } = z.strictObject({ review: reviewCode }).parse(req.body);
      const sid = owner(req.get("cookie"));
      const { userId } = await gestao.readGestao(sid);
      const result = await gestao.readAsOwner(sid, () => verify(userId, review));
      for (const [key, item] of pending) if (item.until <= Date.now()) pending.delete(key);
      if (pending.size >= 1000 || result.until <= Date.now()) return deny();
      const until = Math.min(result.until, Date.now() + 120000);
      pending.set(sid, { userId, review, until });
      res
        .set("Cache-Control", "no-store")
        .json({ ...result.change, expiresAt: new Date(until).toISOString() });
    });
  async function consumeReview(
    sid: string,
    userId: string,
    review: string,
    change: OwnerClientChange,
  ) {
    const item = pending.get(sid);
    if (!verify || item?.userId !== userId || item.review !== review || item.until <= Date.now())
      return deny();
    pending.delete(sid);
    const { change: current, expectedVersion } = await verify(userId, review);
    if (
      item.until <= Date.now() ||
      current.action !== change.action ||
      current.clientId !== change.clientId ||
      ("agentId" in change && (!("agentId" in current) || current.agentId !== change.agentId))
    )
      return deny();
    return expectedVersion;
  }
  app.post("/api/gestao/clientes/:id/decidir", ctx.json, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { action, reason, review } = actions.parse(req.body);
    const sid = owner(req.get("cookie"));
    const { userId } = await gestao.readGestao(sid);
    const result = await gestao.readAsOwner(sid, async (access) => {
      const before = await reads.clientDetail(access, userId, id);
      const expected = {
        approve: "pending",
        reject: "pending",
        active: "blocked",
        blocked: "active",
      }[action];
      if (before.status !== expected) return deny();
      const expectedVersion = review
        ? await consumeReview(sid, userId, review, { clientId: id, action })
        : undefined;
      const base = "/me/clients/" + id;
      if (action === "approve" || action === "reject")
        await hub.call(
          base + "/registration/" + action,
          "POST",
          access,
          action === "reject" && reason ? { reason } : {},
          [],
          false,
          expectedVersion,
        );
      else
        await hub.call(
          base + "/status",
          "PATCH",
          access,
          { status: action },
          [],
          false,
          expectedVersion,
        );
      const after = await reads.clientDetail(access, userId, id);
      if (
        after.status !==
        { approve: "active", reject: "rejected", active: "active", blocked: "blocked" }[action]
      )
        return unavailable();
      return after;
    });
    res.json({ client: result });
  });
  app.post("/api/gestao/agentes/:id/revogar", ctx.json, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { clientId, review } = z
      .strictObject({
        confirmed: z.literal(true),
        clientId: z.uuid(),
        review: reviewCode.optional(),
      })
      .parse(req.body);
    const sid = owner(req.get("cookie"));
    await gestao.readAsOwner(sid, async (access) => {
      const bound = async () =>
        (await reads.approved(access, id)).some((item) => item.clientId === clientId);
      if (!(await bound())) return deny();
      const expectedVersion = review
        ? await consumeReview(sid, (await gestao.readGestao(sid)).userId, review, {
            action: "revoke",
            agentId: id,
            clientId,
          })
        : undefined;
      await hub.call(
        "/me/agents/" + id + "/clients/" + clientId,
        "DELETE",
        access,
        undefined,
        [],
        false,
        expectedVersion,
      );
      if (await bound()) return unavailable();
    });
    res.json({ removed: true });
  });
  app.post("/api/gestao/perfil", ctx.json, async (req, res) => {
    const { celular } = editOwner.parse(req.body);
    await gestao.readAsOwner(owner(req.get("cookie")), (access) =>
      hub.call("/auth/me", "PATCH", access, { celular }),
    );
    res.json({ saved: true });
  });
  app.post("/api/gestao/perfil/senha", ctx.json, async (req, res) => {
    const { currentPassword, newPassword } = change.parse(req.body);
    const sid = owner(req.get("cookie"));
    let changed = false;
    try {
      await gestao.readAsOwner(sid, async (access) => {
        await hub.call("/auth/password", "PATCH", access, { currentPassword, newPassword });
        changed = true;
      });
    } catch (error) {
      if (!changed) throw error;
    }
    await gestao.logoutGestao(sid).catch(() => undefined);
    res.json({ saved: true });
  });
  app.post("/api/admin/perfil", ctx.json, async (req, res) => {
    const { name, lastName, mobile, thumbnailUrl } = editClient.parse(req.body);
    const { access, check } = await client(req.get("cookie"));
    await hub.call("/client-auth/me", "PATCH", access, { name, lastName, mobile, thumbnailUrl });
    await check();
    res.json({ saved: true });
  });
  app.post("/api/admin/perfil/senha", ctx.json, async (req, res) => {
    const { currentPassword, newPassword } = change.parse(req.body);
    const { access } = await client(req.get("cookie"));
    await hub.call("/client-auth/password", "PATCH", access, { currentPassword, newPassword });
    res.json({ saved: true });
  });
  app.post(
    "/api/admin/perfil/foto",
    raw({ type: "multipart/form-data", limit: "2100kb", inflate: false }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body)) return deny();
      const data = await new Response(new Uint8Array(req.body), {
        headers: { "content-type": req.get("content-type") ?? "" },
      })
        .formData()
        .catch(deny);
      const photo = data.get("thumbnail");
      if (
        [...data.keys()].length !== 1 ||
        !photo ||
        typeof photo === "string" ||
        photo.size > 2097152 ||
        !photo.size ||
        !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(photo.type)
      )
        return deny();
      const detected = await fileTypeFromBuffer(new Uint8Array(await photo.arrayBuffer())).catch(
        deny,
      );
      if (detected?.mime !== photo.type) return deny();
      const upload = new FormData();
      upload.set("thumbnail", photo, "thumbnail." + photo.type.slice(6));
      const { access, check } = await client(req.get("cookie"));
      await hub.call("/client-auth/thumbnail", "POST", access, upload);
      await check();
      res.json({ saved: true });
    },
  );
  app.post("/api/admin/contas/:accountRef/manutencao", ctx.json, async (req, res) => {
    const data = maintenance.parse(req.body);
    const { access, check, clientId } = await client(
      req.get("cookie"),
      z
        .string()
        .regex(/^[\w-]{1,120}$/)
        .parse(req.params.accountRef),
    );
    const base = "/client/me/agents";
    if (data.action === "leave") {
      const present = async (id: string) => {
        const result = await hub.call(base + "/" + id, "GET", access, undefined, [403]);
        if (
          result.status === 403 &&
          z.object({ code: z.literal("AGENT_ACCESS_DENIED") }).safeParse(result.data).success
        )
          return false;
        if (
          !z.object({ agent: z.object({ agentId: z.literal(id) }) }).safeParse(result.data).success
        )
          return unavailable();
        return true;
      };
      const { agentIds } = data;
      for (const id of agentIds) if (!(await present(id))) return deny();
      await check();
      if (agentIds.length === 1) await hub.call(base + "/" + agentIds[0], "DELETE", access);
      else await hub.call(base, "DELETE", access, { agentIds });
      const removed: string[] = [];
      for (const id of agentIds) if (!(await present(id))) removed.push(id);
      await check();
      res.json({ removed });
      return;
    }
    const fresh = await auth.login("client", data.email, data.password).catch(deny);
    try {
      const identity = await auth.profile("client", fresh.accessToken);
      if (identity.kind !== "client" || identity.clientId !== clientId || !identity.active)
        return deny();
    } finally {
      if ((await auth.logout("client", fresh.refreshToken)) !== "revoked") deny();
    }
    await check();
    const path = base + "/" + data.agentId + "/client-token";
    const result =
      data.action === "read"
        ? await hub.call(path, "GET", access)
        : await hub.call(path, "PUT", access, { clientToken: data.clientToken });
    const projected = z
      .object({ agentId: z.literal(data.agentId), clientToken: token })
      .safeParse(result.data);
    if (
      !projected.success ||
      (data.action === "write" && projected.data.clientToken !== data.clientToken)
    )
      return unavailable();
    await check();
    res
      .set("Cache-Control", "no-store")
      .json(data.action === "read" ? projected.data : { saved: true });
  });
}
