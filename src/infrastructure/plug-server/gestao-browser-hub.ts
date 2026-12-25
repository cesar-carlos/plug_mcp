import { PersonaV2Error } from "../../domain/persona-v2/model.js";

export function unavailable(): never {
  throw new PersonaV2Error(
    "CAPABILITY_UNAVAILABLE",
    "O hub não confirmou a operação. Confira o estado antes de tentar de novo.",
  );
}

// Only closed browser handlers below the management gate construct paths and payloads.
export class GestaoBrowserHub {
  constructor(
    private readonly origin: string,
    private readonly send: typeof fetch = fetch,
  ) {}
  async call(
    path: string,
    method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT",
    access?: string,
    body?: unknown,
    allowed: readonly number[] = [],
    discard = false,
    expectedVersion?: string,
  ): Promise<{ status: number; data: unknown }> {
    try {
      const response = await this.send(new URL("/api/v1" + path, this.origin), {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: {
          Accept: "application/json",
          ...(expectedVersion ? { "X-MCP-Expected-Version": expectedVersion } : {}),
          ...(access ? { Authorization: "Bearer " + access } : {}),
          ...(body !== undefined && !(body instanceof FormData)
            ? { "Content-Type": "application/json" }
            : {}),
        },
        ...(body === undefined
          ? {}
          : { body: body instanceof FormData ? body : JSON.stringify(body) }),
      });
      if (!response.ok && !allowed.includes(response.status)) {
        await response.body?.cancel();
        return unavailable();
      }
      if (discard) {
        await response.body?.cancel();
        return { status: response.status, data: null };
      }
      const chunks: Buffer[] = [];
      let size = 0;
      const reader = response.body?.getReader();
      if (reader)
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          if (!(part.value instanceof Uint8Array)) {
            await reader.cancel();
            return unavailable();
          }
          const bytes = part.value;
          size += bytes.length;
          if (size > 262144) {
            await reader.cancel();
            return unavailable();
          }
          chunks.push(Buffer.from(bytes));
        }
      return {
        status: response.status,
        data: size ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown) : null,
      };
    } catch {
      return unavailable();
    }
  }
}
