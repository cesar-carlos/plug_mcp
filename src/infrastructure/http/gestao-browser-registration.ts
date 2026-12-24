import { randomBytes } from "node:crypto";
import type { Express, Response, Request } from "express";
import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import { GestaoBrowserHub, unavailable } from "../plug-server/gestao-browser-hub.js";
import type { ProfileTransportContext } from "./persona-v2-profile-transport.js";
import { profileCookieOptions, readOpaqueSessionId } from "./profile-cookies.js";

const email = z.email().max(320);
const password = z.string().min(8).max(128).regex(/[A-Z]/).regex(/[0-9]/);
const phone = z.string().trim().min(1).max(24).optional();
const name = z.string().trim().min(1).max(120);
const register = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("client"),
    email,
    password,
    ownerEmail: email,
    name,
    lastName: name,
    mobile: phone,
  }),
  z.strictObject({ action: z.literal("user"), email, password, celular: phone }),
  z.strictObject({ action: z.literal("retryClient"), email, password, ownerEmail: email }),
  z.strictObject({ action: z.literal("retryUser"), email, password }),
  z.strictObject({ action: z.literal("recover"), email }),
]);
const paths = {
  client: "/client-auth/register",
  user: "/auth/register",
  retryClient: "/client-auth/registration/retry",
  retryUser: "/auth/registration/retry",
  recover: "/client-auth/password-recovery/request",
};
const reviews = [
  {
    type: "client_registration_review",
    path: "cadastro/cliente",
    base: "/client-auth/registration",
  },
  { type: "user_registration_review", path: "cadastro/user", base: "/auth/registration" },
  {
    type: "client_password_recovery_review",
    path: "recuperacao/cliente",
    base: "/client-auth/password-recovery",
  },
] as const;
const opaque = z.string().regex(/^[\w-]{32,128}$/);
const status = z
  .enum(["pending", "approved", "rejected", "blocked", "expired", "unknown"])
  .catch("unknown");
const decision = z.discriminatedUnion("action", [
  z.strictObject({
    confirmed: z.literal(true),
    nonce: opaque,
    action: z.literal("reset"),
    newPassword: password,
  }),
  z.strictObject({ confirmed: z.literal(true), nonce: opaque, action: z.literal("approve") }),
  z.strictObject({
    confirmed: z.literal(true),
    nonce: opaque,
    action: z.literal("reject"),
    reason: z.string().trim().max(500).optional(),
  }),
]);
interface Ticket {
  review: (typeof reviews)[number] | null;
  token: string;
  expiry: number;
  nonce?: string;
}
const random = () => randomBytes(32).toString("base64url");
function deny(): never {
  throw new PersonaV2Error(
    "AUTHORIZATION_DENIED",
    "Código inválido ou expirado. Abra novamente o e-mail.",
  );
}

export function registerBrowserRegistration(
  app: Express,
  ctx: Omit<ProfileTransportContext, "readAdminSession">,
  origin: string,
  send: typeof fetch = fetch,
): void {
  const hub = new GestaoBrowserHub(origin, send);
  const tickets = new Map<string, Ticket>();
  const attempts = new Map<string, { expires: number; count: number }>();
  const ttl = 15 * 60 * 1000;
  const base = "/api/publico/contas";
  const cookie = (poll: boolean) =>
    (ctx.secure ? "__Host-" : "") + "persona_" + (poll ? "poll" : "review");
  function remember(res: Response, review: Ticket["review"], token: string) {
    const key = random();
    if (tickets.size >= 2048) return unavailable();
    tickets.set(key, { review, token, expiry: Date.now() + ttl });
    res.cookie(cookie(!review), key, profileCookieOptions(ctx.secure, ttl));
  }
  function lookup(req: Request, poll = false) {
    let key: string;
    try {
      key = readOpaqueSessionId(req.get("cookie"), cookie(poll));
    } catch {
      return null;
    }
    const item = tickets.get(key);
    if (!item || !!item.review === poll || item.expiry <= Date.now()) return null;
    return { key, item };
  }
  const limit = (req: Request, res: Response, next: () => void) => {
    const now = Date.now();
    for (const [key, ticket] of tickets) if (ticket.expiry <= now) tickets.delete(key);
    for (const [key, attempt] of attempts) if (attempt.expires <= now) attempts.delete(key);
    const ip = req.ip ?? "unknown";
    const entry = attempts.get(ip) ?? { expires: now + 60000, count: 0 };
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    if (++entry.count > 30 || attempts.size >= 4096) {
      res.status(429).end();
      return;
    }
    attempts.set(ip, entry);
    next();
  };
  app.use(base, limit);
  for (const review of reviews)
    app.get("/publico/" + review.path + "/revisao", limit, (req, res) => {
      if (req.get("host") !== new URL(ctx.origin).host) return deny();
      const { token } = z.strictObject({ token: opaque }).parse(req.query);
      remember(res, review, token);
      res.redirect(303, "/app/?revisao=1");
    });
  app.post(base, ctx.json, async (req, res) => {
    const { action, ...payload } = register.parse(req.body);
    const result = await hub.call(paths[action], "POST", undefined, payload);
    if (result.status === 202) {
      res.status(202).json({ state: "accepted" });
      return;
    }
    if (result.status !== 201 || (action !== "client" && action !== "user")) return unavailable();
    if (action === "client") {
      const parsed = z.object({ registrationPollToken: opaque }).safeParse(result.data);
      if (!parsed.success) return unavailable();
      remember(res, null, parsed.data.registrationPollToken);
    }
    res.status(201).json({ state: "created", poll: action === "client" });
  });
  app.post(base + "/situacao", ctx.json, async (req, res) => {
    const current = lookup(req, true);
    if (!current) return deny();
    const result = await hub.call(
      "/client-auth/registration/status?token=" + current.item.token,
      "GET",
    );
    res.json(z.object({ status }).parse(result.data));
  });
  app.post(base + "/revisao", ctx.json, async (req, res) => {
    const current = lookup(req);
    if (!current?.item.review) {
      res.json({ review: null });
      return;
    }
    const { item } = current;
    const { base, type } = current.item.review;
    const result = await hub.call(base + "/review?format=json&token=" + item.token, "GET");
    const review = z
      .object({
        kind: z.literal(type),
        decisionEligible: z.boolean(),
        email: email.optional(),
        clientEmail: email.optional(),
        clientName: z.string().max(256).optional(),
        ownerEmail: email.optional(),
        tokenStatus: status.optional(),
        status: status.optional(),
      })
      .parse(result.data);
    let state = review.tokenStatus ?? review.status ?? "unknown";
    if (type !== "client_registration_review" && review.decisionEligible) {
      const response = await hub.call(base + "/status?token=" + item.token, "GET");
      state = z.object({ status }).parse(response.data).status;
    }
    const eligible = review.decisionEligible && state === "pending";
    item.nonce = eligible ? random() : "";
    res.json({
      review: {
        kind: type,
        email: review.clientEmail ?? review.email,
        name: review.clientName,
        owner: review.ownerEmail,
        state,
        nonce: item.nonce,
      },
    });
  });
  app.post(base + "/decidir", ctx.json, async (req, res) => {
    const data = decision.parse(req.body);
    const current = lookup(req);
    if (!current?.item.review || current.item.nonce !== data.nonce) return deny();
    const { base, type } = current.item.review;
    if ((data.action === "reset") !== (type === "client_password_recovery_review")) return deny();
    tickets.delete(current.key);
    const payload = {
      token: current.item.token,
      ...(data.action === "reset"
        ? { newPassword: data.newPassword }
        : data.action === "reject" && data.reason
          ? { reason: data.reason }
          : {}),
    };
    await hub.call(base + "/" + data.action, "POST", undefined, payload, [], true);
    res.json({ saved: true });
  });
}
