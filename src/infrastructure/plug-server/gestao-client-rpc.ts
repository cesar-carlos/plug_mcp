import { randomUUID } from "node:crypto";
import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

export async function clientRpc(
  origin: string,
  access: string,
  agentId: string,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  try {
    const id = randomUUID();
    const response = await fetch(new URL("/api/v1/agents/commands", origin), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(35000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + access },
      body: JSON.stringify({
        agentId,
        timeoutMs: 30000,
        command: { jsonrpc: "2.0", id, method, params },
      }),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw Error();
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      const value: unknown = part.value;
      if (!(value instanceof Uint8Array)) throw Error();
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) {
        await reader.cancel();
        throw Error();
      }
      chunks.push(value);
    }
    // Hub serializes a single JSON-RPC response without the jsonrpc field.
    const bridge = z.object({
      mode: z.literal("bridge"),
      agentId: z.literal(agentId),
      requestId: z.string().min(1),
      error: z.never().optional(),
      success: z.literal(true).optional(),
      response: z.object({
        type: z.literal("single"),
        success: z.literal(true),
        error: z.never().optional(),
        item: z.object({
          id: z.literal(id),
          success: z.literal(true),
          error: z.never().optional(),
          jsonrpc: z.literal("2.0").optional(),
          result: z.unknown(),
        }),
      }),
    });
    const result = bridge.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))).response.item
      .result;
    if (result == null) throw Error();
    return result;
  } catch {
    throw new PersonaV2Error(
      "AUTHORIZATION_DENIED",
      "O agente não confirmou a solicitação. Confira o estado antes de prosseguir.",
    );
  }
}
