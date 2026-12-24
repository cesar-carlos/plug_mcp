import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

const pwa = "/client/me/pwa/";
const ids = z
  .array(z.uuid())
  .min(1)
  .max(100)
  .refine((v) => new Set(v).size === v.length);
export const localAccess = z.strictObject({ agentIds: ids });
const publicKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{87}$/)
  .refine((s) => Buffer.from(s, "base64url")[0] === 4);
const endpoint = z
  .url()
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      (url.hostname === "fcm.googleapis.com" ||
        url.hostname === "updates.push.services.mozilla.com" ||
        /^[a-z0-9.-]+\.notify\.windows\.com$/.test(url.hostname))
    );
  });
export const subscribe = z.strictObject({
  installationId: z.uuid(),
  confirmed: z.literal(true),
  endpoint,
  keys: z.strictObject({ p256dh: publicKey, auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }),
});
export const unsubscribe = subscribe.pick({ installationId: true, confirmed: true });
export const announcement = z.strictObject({
  status: z.enum(["maintenance", "ready", "unavailable"]),
  attachment: z.boolean(),
});
export type Announcement = z.infer<typeof announcement>;
export const eventName = "client:custom.status.changed";

function unavailable(): never {
  throw new PersonaV2Error(
    "CAPABILITY_UNAVAILABLE",
    "Não foi possível confirmar a resposta do servidor.",
  );
}

export class HubClientServices {
  constructor(
    private readonly origin: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  async key(access: string): Promise<{ enabled: boolean; publicKey: string | null }> {
    return this.send(
      access,
      pwa + "push-key",
      {},
      200,
      z.object({
        success: z.literal(true),
        data: z.discriminatedUnion("enabled", [
          z.object({ enabled: z.literal(true), publicKey }),
          z.object({ enabled: z.literal(false), publicKey: z.null() }),
        ]),
      }),
    ).then((r) => r.data);
  }

  async local(
    access: string,
    clientId: string,
    body: z.infer<typeof localAccess>,
  ): Promise<{ agentIds: string[]; issuedAt: string; expiresAt: string }> {
    const result = await this.send(
      access,
      pwa + "offline-authorization",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
      200,
      z.object({
        success: z.literal(true),
        data: z.object({
          version: z.literal(1),
          userId: z.literal(clientId),
          agentIds: ids,
          issuedAt: z.iso.datetime(),
          expiresAt: z.iso.datetime(),
        }),
      }),
    );
    const { agentIds, issuedAt, expiresAt } = result.data;
    if (
      [...agentIds].sort().join() !== [...body.agentIds].sort().join() ||
      Date.parse(expiresAt) - Date.parse(issuedAt) > 86400000
    )
      unavailable();
    return { agentIds, issuedAt, expiresAt };
  }

  async subscription(
    access: string,
    body: z.infer<typeof subscribe> | z.infer<typeof unsubscribe>,
  ): Promise<{ subscribed: boolean }> {
    const init =
      "keys" in body
        ? { method: "PUT", body: JSON.stringify({ endpoint: body.endpoint, keys: body.keys }) }
        : { method: "DELETE" };
    await this.send(access, pwa + "subscriptions/" + body.installationId, init, 204, z.undefined());
    return { subscribed: "keys" in body };
  }

  async publish(
    access: string,
    attemptId: string,
    notice: Announcement,
  ): Promise<{ eventName: string; localRecipients: number }> {
    const payload = { status: notice.status };
    const event = JSON.stringify({ eventName, payload });
    const form = new FormData();
    if (notice.attachment) {
      form.set("event", event);
      form.set(
        "files",
        new Blob([JSON.stringify(payload)], { type: "application/json" }),
        "status.json",
      );
    }
    const result = await this.send(
      access,
      "/client/me/socket-events",
      {
        method: "POST",
        headers: { "Idempotency-Key": attemptId },
        body: notice.attachment ? form : event,
      },
      202,
      z.object({
        success: z.literal(true),
        eventName: z.literal(eventName),
        idempotencyKey: z.literal(attemptId),
        recipients: z.int().nonnegative(),
      }),
    );
    return { eventName, localRecipients: result.recipients };
  }

  private async send<T>(
    access: string,
    path: string,
    init: RequestInit,
    status: number,
    schema: z.ZodType<T>,
  ): Promise<T> {
    try {
      const response = await this.request(new URL("/api/v1" + path, this.origin), {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: {
          authorization: "Bearer " + access,
          accept: "application/json",
          ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
      });
      if (response.status !== status) {
        await response.body?.cancel();
        unavailable();
      }
      if (status === 204) return schema.parse(undefined);
      const reader = response.body?.getReader();
      if (!reader) unavailable();
      const chunks: Uint8Array[] = [];
      let length = 0;
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const value: unknown = chunk.value;
        if (!(value instanceof Uint8Array)) unavailable();
        length += value.byteLength;
        if (length > 16384) {
          await reader.cancel();
          unavailable();
        }
        chunks.push(value);
      }
      return schema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      return unavailable();
    }
  }
}
