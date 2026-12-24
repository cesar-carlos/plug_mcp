import { createHash, randomUUID } from "node:crypto";
import type { Express, Request } from "express";
import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  classifyEventContent,
  GESTAO_F06_REVIEW_TTL_MS,
} from "../../domain/persona-v2/gestao/eventos.js";
import {
  HubClientServices,
  type Announcement,
  announcement,
  eventName,
  localAccess,
  subscribe,
  unsubscribe,
} from "../plug-server/gestao-client-services.js";
import type { ProfileTransportContext } from "./persona-v2-profile-transport.js";

interface Dependencies {
  origin: string;
  now(): Date;
  validateSession(
    id: string,
  ): Promise<{ owner: { hubClientId: string }; accessToken: string; expiresAt: Date }>;
  current(id: string): string | undefined;
  request?: typeof fetch;
}

interface Review {
  binding: string;
  expires: number;
  notice: Announcement;
  claimed: boolean;
  receipt?: { eventName: string; localRecipients: number };
}

function denied(): never {
  throw new PersonaV2Error(
    "AUTHORIZATION_DENIED",
    "Sessão ou tentativa indisponível. Confira a conta e a validade.",
  );
}

const attempt = z.strictObject({ attemptId: z.uuid() });
const publish = attempt.extend({ confirmed: z.literal(true) });
const devices = "/api/admin/dispositivos/";
const events = "/api/admin/eventos/";

// This worker never controls the console or APIs, reads payloads or caches responses.
const worker = `self.addEventListener("push", event => {
  event.waitUntil(self.registration.showNotification("Se7e", {body:"Abra o console para conferir as novidades."}));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/app/"));
});`;

export function registerClientServices(
  app: Express,
  ctx: ProfileTransportContext,
  deps: Dependencies,
): void {
  const hub = new HubClientServices(deps.origin, deps.request);
  const reviews = new Map<string, Review>();
  const now = () => deps.now().getTime();

  async function authorize(req: Request) {
    z.strictObject({}).parse(req.query);
    const id = ctx.readAdminSession(req.get("cookie"));
    const { owner, accessToken, expiresAt } = await deps.validateSession(id);
    const clientId = owner.hubClientId;
    const binding = createHash("sha256")
      .update(JSON.stringify([id, clientId]))
      .digest("hex");
    const current = () => {
      if (deps.current(id) !== clientId || expiresAt.getTime() <= now()) denied();
    };
    current();
    return { binding, accessToken, clientId, expires: expiresAt.getTime(), current };
  }

  app.get("/app/notificacoes/:account/push.js", (req, res) => {
    z.string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(req.params.account);
    res.set("Cache-Control", "no-store").type("application/javascript").send(worker);
  });
  app.use(["/api/admin/dispositivos", "/api/admin/eventos"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get(devices + "push-key", async (req, res) => {
    const session = await authorize(req);
    const key = await hub.key(session.accessToken);
    session.current();
    res.json(key);
  });
  app.post(devices + "leitura-local", ctx.json, async (req, res) => {
    const body = localAccess.parse(req.body);
    const session = await authorize(req);
    const lease = await hub.local(session.accessToken, session.clientId, body);
    session.current();
    const expires = Math.min(Date.parse(lease.expiresAt), session.expires);
    if (
      Date.parse(lease.issuedAt) > now() + 30000 ||
      expires <= now() ||
      expires <= Date.parse(lease.issuedAt)
    )
      denied();
    res.json({ ...lease, expiresAt: new Date(expires).toISOString() });
  });
  for (const [action, schema] of [
    ["inscrever", subscribe],
    ["cancelar", unsubscribe],
  ] as const) {
    app.post(devices + action, ctx.json, async (req, res) => {
      const data = schema.parse(req.body);
      const session = await authorize(req);
      const result = await hub.subscription(session.accessToken, data);
      session.current();
      res.json(result);
    });
  }

  app.post(events + "previa", ctx.json, async (req, res) => {
    const notice = announcement.parse(req.body);
    const session = await authorize(req);
    const classification = classifyEventContent(
      { status: notice.status },
      notice.attachment
        ? [
            {
              fieldName: "files",
              originalName: "status.json",
              mimeType: "application/json",
              sizeBytes: Buffer.byteLength(JSON.stringify({ status: notice.status })),
            },
          ]
        : [],
    );
    for (const [key, review] of reviews) if (review.expires <= now()) reviews.delete(key);
    if (
      !classification.allowed ||
      reviews.size >= 5000 ||
      [...reviews.values()].filter((item) => item.binding === session.binding).length >= 50
    )
      denied();
    const attemptId = randomUUID();
    const expires = Math.min(session.expires, now() + GESTAO_F06_REVIEW_TTL_MS);
    reviews.set(attemptId, { notice, expires, binding: session.binding, claimed: false });
    const payload = { status: notice.status };
    res.json({
      attemptId,
      eventName,
      ...notice,
      expiresAt: new Date(expires).toISOString(),
      eventBytes: Buffer.byteLength(JSON.stringify({ eventName, payload })),
      attachmentBytes: notice.attachment ? Buffer.byteLength(JSON.stringify(payload)) : 0,
    });
  });
  app.post(events + "publicar", ctx.json, async (req, res) => {
    const { attemptId } = publish.parse(req.body);
    const session = await authorize(req);
    const review = reviews.get(attemptId);
    if (review?.binding !== session.binding || review.claimed || review.expires <= now()) denied();
    // Single synchronous claim. A failed or lost response never permits another dispatch.
    review.claimed = true;
    review.receipt = await hub.publish(session.accessToken, attemptId, review.notice);
    session.current();
    res.json(review.receipt);
  });
  app.post(events + "conferir", ctx.json, async (req, res) => {
    const { attemptId } = attempt.parse(req.body);
    const session = await authorize(req);
    const review = reviews.get(attemptId);
    if (!review?.receipt || review.binding !== session.binding || review.expires <= now()) denied();
    res.json(review.receipt);
  });
}
