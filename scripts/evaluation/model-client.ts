import { request } from "node:http";
import { z } from "zod";

// Operator-only protocol. A local gateway owns inference credentials and model pinning.
const port = z
  .string()
  .regex(/^[1-9]\d{3,4}$/)
  .transform(Number)
  .pipe(z.int().min(1024).max(65535));
const label = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,119}$/);
const configuration = z
  .object({
    enabled: z.literal("true"),
    modelPort: port,
    judgePort: port,
    name: label,
    revision: label,
  })
  .refine((value) => value.modelPort !== value.judgePort);
const completion = z.object({
  model: label,
  choices: z.tuple([
    z.object({
      finish_reason: z.literal("stop"),
      message: z.object({
        role: z.literal("assistant"),
        content: z.string().min(1),
        refusal: z.null().optional(),
        tool_calls: z.null().optional(),
        function_call: z.null().optional(),
      }),
    }),
  ]),
});
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const TIMEOUT_MS = 60_000;
export interface InferenceMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

function post(localPort: number, body: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        agent: false,
        hostname: "127.0.0.1",
        port: localPort,
        method: "POST",
        path: "/v1/chat/completions",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "accept-encoding": "identity",
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        const fail = (): void => {
          reject(new Error("Invalid inference response"));
          response.destroy();
        };
        response.on("error", fail);
        if (
          response.statusCode !== 200 ||
          !/^application\/json(?:;|$)/i.test(response.headers["content-type"] ?? "") ||
          Number(response.headers["content-length"] ?? 0) > MAX_RESPONSE_BYTES
        ) {
          fail();
          return;
        }
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            fail();
            return;
          }
          chunks.push(chunk);
        });
        response.once("end", () => {
          if (!response.complete) {
            fail();
            return;
          }
          resolve(Buffer.concat(chunks));
        });
      },
    );
    req.once("error", reject);
    req.end(body);
  });
}

interface InferenceClient {
  name: string;
  revision: string;
  complete<T>(messages: readonly InferenceMessage[], schema: z.ZodType<T>): Promise<T>;
}

export function localInference(role: "MODEL" | "JUDGE"): InferenceClient {
  const options = configuration.safeParse({
    enabled: process.env.PERSONA_AI_EVAL_ENABLED,
    modelPort: process.env.PERSONA_AI_MODEL_PORT,
    judgePort: process.env.PERSONA_AI_JUDGE_PORT,
    name: process.env[`PERSONA_AI_${role}_NAME`],
    revision: process.env[`PERSONA_AI_${role}_REVISION`],
  });
  if (!options.success) {
    throw new Error("Explicit local inference configuration required");
  }
  const { name, revision, modelPort, judgePort } = options.data;
  return {
    name,
    revision,
    async complete<T>(messages: readonly InferenceMessage[], schema: z.ZodType<T>): Promise<T> {
      try {
        const body = JSON.stringify({
          model: name,
          messages,
          stream: false,
          temperature: 0,
          response_format: { type: "json_object" },
          max_tokens: role === "MODEL" ? 8192 : 256,
        });
        if (Buffer.byteLength(body) > MAX_REQUEST_BYTES) {
          throw new Error("Inference request too large");
        }
        const bytes = await post(role === "MODEL" ? modelPort : judgePort, body);
        const parsed = completion.parse(
          JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        );
        if (parsed.model !== name) {
          throw new Error("Unexpected inference model");
        }
        return schema.parse(JSON.parse(parsed.choices[0].message.content));
      } catch {
        // Neither schema errors nor provider responses may escape this boundary.
        throw new Error("Local inference failed");
      }
    },
  };
}
