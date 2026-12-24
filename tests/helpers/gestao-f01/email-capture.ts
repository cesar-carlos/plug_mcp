import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { GESTAO_F01_HOST, GESTAO_F01_PORTS } from "./resources.js";

export type GestaoF01EmailKind = "client-registration" | "user-registration" | "password-recovery";

export interface GestaoF01CapturedEmail {
  readonly kind: GestaoF01EmailKind;
  readonly to: string;
  readonly capturedAt: string;
  readonly token?: string;
  readonly body: string;
}

export class GestaoF01EmailCapture {
  readonly messages: GestaoF01CapturedEmail[] = [];
  private server: Server | undefined;

  capture(message: Omit<GestaoF01CapturedEmail, "capturedAt">): GestaoF01CapturedEmail {
    const recorded: GestaoF01CapturedEmail = {
      ...message,
      capturedAt: new Date().toISOString(),
    };
    this.messages.push(recorded);
    return recorded;
  }

  latest(kind: GestaoF01EmailKind, to?: string): GestaoF01CapturedEmail | undefined {
    return [...this.messages]
      .reverse()
      .find((message) => message.kind === kind && (to === undefined || message.to === to));
  }

  async listen(port = GESTAO_F01_PORTS.email): Promise<string> {
    if (this.server) {
      throw new Error("Captura de e-mail F01 já está escutando.");
    }
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(port, GESTAO_F01_HOST, resolve);
    });
    return `http://${GESTAO_F01_HOST}:${port}`;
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
    if (req.method === "GET" && req.url === "/messages") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ messages: this.messages }));
      return;
    }
    res.writeHead(404);
    res.end();
  }
}
