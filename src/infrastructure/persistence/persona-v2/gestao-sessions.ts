import type { CryptoPort } from "../../../domain/ports/crypto.port.js";
import type {
  GestaoUserSession,
  GestaoUserSessionPort,
} from "../../../domain/ports/gestao-web.port.js";
import { MemoryOpaqueSessions } from "./opaque-sessions.js";

export class MemoryGestaoSessions implements GestaoUserSessionPort {
  private readonly inner: MemoryOpaqueSessions<GestaoUserSession>;

  constructor(crypto: CryptoPort, capacity = 1000) {
    this.inner = new MemoryOpaqueSessions(crypto, capacity);
  }

  create(session: GestaoUserSession): string {
    return this.inner.create(session);
  }

  find(opaqueId: string, now: Date): GestaoUserSession | null {
    return this.inner.find(opaqueId, now);
  }

  replace(opaqueId: string, session: GestaoUserSession, now: Date): boolean {
    return this.inner.replace(opaqueId, session, now);
  }

  remove(opaqueId: string): void {
    this.inner.remove(opaqueId);
  }
}
