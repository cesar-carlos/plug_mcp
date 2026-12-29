import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { z } from "zod";

export class FixtureAuthenticationDenied extends Error {
  constructor(
    readonly body: unknown,
    readonly tokenRevoked: boolean,
  ) {
    super("Fixture access denied");
  }
}

// Direct IPv4 with no connection reuse, redirect, proxy, retries or alternate endpoint.
export function fixtureRpc(
  port: number,
  bearer: string,
  expires: number,
  signal: AbortSignal,
): (method: string, params: unknown) => Promise<unknown> {
  return async (method: string, params: unknown): Promise<unknown> => {
    const id = randomUUID();
    const remaining = expires - Date.now();
    const body = JSON.stringify({ jsonrpc: "2.0", method, id, params });
    if (remaining <= 0 || Buffer.byteLength(body) > 256 * 1024 || signal.aborted) {
      throw new Error("Fixture unavailable");
    }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(Math.min(65000, remaining))]);
    return new Promise<unknown>((resolve, reject) => {
      const fail = (): void => reject(new Error("Fixture RPC failed"));
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/mcp",
          agent: false,
          signal: deadline,
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${bearer}`,
          },
        },
        (response) => {
          const format = response.headers["content-type"]?.split(";")[0];
          const denied = response.statusCode === 401 && format === "application/json";
          if (
            (!denied && response.statusCode !== 200) ||
            (format !== "application/json" && format !== "text/event-stream")
          ) {
            response.destroy();
            fail();
            return;
          }
          const chunks: Buffer[] = [];
          let bytes = 0;
          response.on("error", fail);
          response.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 4 * 1024 * 1024) {
              response.destroy();
              fail();
              return;
            }
            chunks.push(chunk);
          });
          response.on("end", () => {
            try {
              if (!response.complete || deadline.aborted) {
                fail();
                return;
              }
              const text = Buffer.concat(chunks).toString("utf8");
              if (denied) {
                const { error } = z
                  .object({
                    error: z.object({
                      code: z.enum(["AUTHORIZATION_DENIED", "STALE_AUTHORIZATION"]),
                      stage: z.literal("authentication"),
                      source: z.literal("mcp"),
                      retryable: z.literal(false),
                      supportId: z.uuid(),
                      details: z.object({
                        authenticationMode: z.literal("bearer"),
                        authorizationReason: z.string(),
                      }),
                    }),
                  })
                  .parse(JSON.parse(text));
                const { details, ...diagnostic } = error;
                reject(
                  new FixtureAuthenticationDenied(
                    { error: diagnostic },
                    details.authorizationReason === "token_revoked",
                  ),
                );
                return;
              }
              const frames =
                format === "application/json"
                  ? [text]
                  : text
                      .split(/\r?\n/)
                      .filter((line) => line.startsWith("data:"))
                      .map((line) => line.slice(5).trim())
                      .filter(Boolean);
              if (frames.length !== 1) {
                fail();
                return;
              }
              const rpc = z
                .strictObject({
                  jsonrpc: z.literal("2.0"),
                  id: z.literal(id),
                  result: z.object({}).passthrough(),
                })
                .parse(JSON.parse(frames[0]!));
              resolve(rpc.result);
            } catch {
              fail();
            }
          });
        },
      );
      req.on("error", fail);
      req.end(body);
    });
  };
}
