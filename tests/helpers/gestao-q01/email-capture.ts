import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { GESTAO_Q01_HOST, GESTAO_Q01_PORTS } from "./resources.js";

export type GestaoQ01EmailKind =
  | "client-access-request"
  | "client-access-approved"
  | "client-access-rejected"
  | "client-registration"
  | "user-registration"
  | "password-recovery";

export interface GestaoQ01CapturedEmail {
  readonly kind: GestaoQ01EmailKind;
  readonly to: string;
  readonly capturedAt: string;
  readonly subject: string;
  readonly token?: string;
  readonly agentId?: string;
  readonly clientEmail?: string;
  readonly body: string;
}

export class GestaoQ01EmailCapture {
  readonly messages: GestaoQ01CapturedEmail[] = [];
  private server: Server | undefined;

  capture(message: Omit<GestaoQ01CapturedEmail, "capturedAt">): GestaoQ01CapturedEmail {
    const recorded: GestaoQ01CapturedEmail = {
      ...message,
      capturedAt: new Date().toISOString(),
    };
    this.messages.push(recorded);
    return recorded;
  }

  forRecipient(email: string): readonly GestaoQ01CapturedEmail[] {
    return this.messages.filter((message) => message.to === email);
  }

  latest(kind: GestaoQ01EmailKind, to?: string): GestaoQ01CapturedEmail | undefined {
    return [...this.messages]
      .reverse()
      .find((message) => message.kind === kind && (to === undefined || message.to === to));
  }

  clear(): void {
    this.messages.length = 0;
  }

  async listen(port = GESTAO_Q01_PORTS.email): Promise<string> {
    if (this.server) {
      throw new Error("Captura de e-mail Q01 já está escutando.");
    }
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(port, GESTAO_Q01_HOST, resolve);
    });
    return `http://${GESTAO_Q01_HOST}:${port}`;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (!server) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, count: this.messages.length }));
      return;
    }
    if (req.method === "GET" && req.url === "/messages") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ messages: this.messages }));
      return;
    }
    if (req.method === "POST" && req.url === "/capture") {
      const body = await readBody(req);
      const parsed = JSON.parse(body) as Omit<GestaoQ01CapturedEmail, "capturedAt">;
      this.capture(parsed);
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  }
}

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
};
