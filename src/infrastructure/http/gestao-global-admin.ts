import type { Express, Request } from "express";
import { z } from "zod";
import type { GestaoWebSessions } from "../../application/persona-v2/gestao-web-sessions.js";
import type { OwnerReadTokens } from "../../application/persona-v2/gestao-owner-read-tokens.js";
import type { GestaoOAuth } from "../../application/persona-v2/gestao-oauth.js";
import type { CryptoPort } from "../../domain/ports/crypto.port.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  adminImpact,
  globalAgent,
  globalChange,
  globalCounters,
  type GlobalChange,
} from "../../application/persona-v2/gestao-global-admin.js";
import { profileCookieName, readOpaqueSessionId } from "./profile-cookies.js";
import { createRateLimiter } from "./rate-limit.js";

const denied = () =>
  new PersonaV2Error("AUTHORIZATION_DENIED", "Revisão administrativa indisponível.");
const invalid = () =>
  new PersonaV2Error(
    "CAPABILITY_UNAVAILABLE",
    "Resposta administrativa indisponível. Confira o estado atual.",
  );
const reviewCode = z.string().regex(/^[a-zA-Z0-9_-]{1,4096}$/);
const preview = z.union([globalChange, z.strictObject({ review: reviewCode })]);
const listing = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,5}$/)
    .default("1"),
  search: z.string().trim().max(120).optional(),
  status: z.enum(["active", "inactive"]).optional(),
});
interface Challenge {
  userId: string;
  hash: string;
  until: number;
  ticket: string;
  change: GlobalChange;
  review: string | undefined;
}
export function registerGlobalAdmin(
  app: Express,
  sessions: GestaoWebSessions,
  hubOrigin: string,
  origin: string,
  secure: boolean,
  crypto: CryptoPort,
  tokens?: OwnerReadTokens,
  oauth?: GestaoOAuth,
  send: typeof fetch = fetch,
): void {
  const pending = new Map<string, Challenge>();
  async function actor(req: Request) {
    const id = readOpaqueSessionId(req.get("cookie"), profileCookieName("gestao", secure));
    const session = await sessions.readGestao(id);
    if (!session.admin) throw denied();
    return { id, userId: session.userId };
  }
  async function call(
    access: string,
    path: string,
    method = "GET",
    body?: unknown,
    expected?: string,
  ): Promise<unknown> {
    const response = await send(hubOrigin + "/api/v1" + path, {
      method,
      headers: {
        authorization: "Bearer " + access,
        "X-MCP-Origin": origin,
        ...(expected ? { "X-MCP-Expected-Version": expected } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw invalid();
    }
    const reader = response.body.getReader();
    let size = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      if (!(r.value instanceof Uint8Array) || (size += r.value.byteLength) > 262144) {
        await reader.cancel();
        throw invalid();
      }
      chunks.push(r.value);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    if (path === "/metrics") {
      if (!response.headers.get("content-type")?.startsWith("text/plain")) throw invalid();
      return { prometheus: text };
    }
    return JSON.parse(text) as unknown;
  }
  async function inspect(access: string, change: GlobalChange) {
    const query =
      "agentId" in change
        ? "kind=agent&agentId=" + change.agentId
        : "kind=user&userId=" + change.userId;
    return adminImpact(change, await call(access, "/management/admin-review?" + query));
  }
  async function reviewedChange(userId: string, review: string) {
    if (!tokens) throw denied();
    return tokens.verifyGlobalReview(userId, review, oauth);
  }
  app.get("/api/gestao/metricas", async (req, res) => {
    const { id } = await actor(req);
    const raw = await sessions.readAsOwner(id, (access) =>
      call(access, "/management/admin-review?kind=metrics"),
    );
    res.set("Cache-Control", "no-store").json(globalCounters.parse(raw));
  });
  app.get("/api/gestao/metricas/prometheus", async (req, res) => {
    const { id } = await actor(req);
    res
      .set("Cache-Control", "no-store")
      .json(await sessions.readAsOwner(id, (access) => call(access, "/metrics")));
  });
  for (const path of ["/api/gestao/global/agentes", "/api/gestao/usuarios/:userId/agentes"]) {
    app.get(path, async (req, res) => {
      const { id } = await actor(req);
      const { page, search, status } = listing.parse(req.query);
      const userId = req.params.userId ? z.uuid().parse(req.params.userId) : undefined;
      if (userId && (search || status)) throw denied();
      const url = userId ? "/users/" + userId + "/agents?" : "/agents/catalog?scope=global&";
      const query = new URLSearchParams({
        page,
        pageSize: "20",
        ...(search ? { search } : {}),
        ...(status ? { status } : {}),
      });
      const data = await sessions.readAsOwner(id, (access) => call(access, url + query.toString()));
      res.set("Cache-Control", "no-store").json(
        z
          .object({
            agents: z.array(globalAgent).max(20),
            total: z.int().nonnegative(),
            page: z.literal(Number(page)),
            pageSize: z.literal(20),
          })
          .parse(data),
      );
    });
  }
  app.post("/api/gestao/global/previa", async (req, res) => {
    const { id, userId } = await actor(req);
    const body = preview.parse(req.body);
    const review = "review" in body ? body.review : undefined;
    const change = "review" in body ? await reviewedChange(userId, body.review) : body;
    if ("userId" in change && change.userId === userId) throw denied();
    const impact = await sessions.readAsOwner(id, (access) => inspect(access, change));
    for (const [sid, item] of pending) if (item.until <= Date.now()) pending.delete(sid);
    if (pending.size >= 1000) throw invalid();
    const ticket = crypto.randomId();
    const until = Date.now() + 120000;
    pending.set(id, {
      userId,
      change,
      review,
      ticket,
      until,
      hash: crypto.sha256Hex(JSON.stringify(impact)),
    });
    res
      .set("Cache-Control", "no-store")
      .json({ ticket, change, impact, expiresAt: new Date(until).toISOString() });
  });
  app.post(
    "/api/gestao/global/confirmar",
    createRateLimiter({ windowMs: 60000, max: 10 }),
    async (req, res) => {
      const { id, userId } = await actor(req);
      const body = z.strictObject({ ticket: z.uuid(), confirmed: z.literal(true) }).parse(req.body);
      const item = pending.get(id);
      if (item?.ticket !== body.ticket || item.userId !== userId || item.until <= Date.now())
        throw denied();
      pending.delete(id);
      const { change } = item;
      await sessions.readAsOwner(id, async (access) => {
        if (item.review) await reviewedChange(userId, item.review);
        const current = await inspect(access, change);
        if (crypto.sha256Hex(JSON.stringify(current)) !== item.hash || item.until <= Date.now())
          throw denied();
        if ("agentId" in change && "updatedAt" in current) {
          z.object({
            agent: z.object({ agentId: z.literal(change.agentId), status: z.literal("inactive") }),
          }).parse(
            await call(
              access,
              "/agents/catalog/" + change.agentId,
              "DELETE",
              undefined,
              current.updatedAt,
            ),
          );
        } else if ("userId" in change && "authorityVersion" in current) {
          z.object({
            user: z.object({ id: z.literal(change.userId), status: z.literal(change.status) }),
          }).parse(
            await call(
              access,
              "/admin/users/" + change.userId + "/status",
              "PATCH",
              {
                status: change.status,
              },
              String(current.authorityVersion),
            ),
          );
        } else throw denied();
      });
      res.set("Cache-Control", "no-store").json({ confirmed: true });
    },
  );
}
