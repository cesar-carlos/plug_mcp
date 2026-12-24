import type { CryptoPort } from "../../../domain/ports/crypto.port.js";
import type { OpaqueSessionPort } from "../../../domain/ports/gestao-web.port.js";

/** Hub JWT stays server-side; only a hash of the opaque browser ID is indexed. */
export class MemoryOpaqueSessions<
  T extends { readonly expiresAt: Date },
> implements OpaqueSessionPort<T> {
  private readonly sessions = new Map<string, T>();

  constructor(
    private readonly crypto: CryptoPort,
    private readonly capacity = 1000,
  ) {}

  create(session: T): string {
    this.purgeExpired();
    if (this.sessions.size >= this.capacity) {
      throw new Error("Limite de sessões administrativas atingido.");
    }
    const id = this.crypto.randomToken(32);
    this.sessions.set(this.crypto.sha256Hex(id), session);
    return id;
  }

  find(opaqueId: string, now: Date): T | null {
    const key = this.crypto.sha256Hex(opaqueId);
    const session = this.sessions.get(key);
    if (!session || session.expiresAt <= now) {
      this.sessions.delete(key);
      return null;
    }
    return session;
  }

  replace(opaqueId: string, session: T, now: Date): boolean {
    const key = this.crypto.sha256Hex(opaqueId);
    const current = this.sessions.get(key);
    if (!current || current.expiresAt <= now) {
      this.sessions.delete(key);
      return false;
    }
    this.sessions.set(key, session);
    return true;
  }

  remove(opaqueId: string): void {
    this.sessions.delete(this.crypto.sha256Hex(opaqueId));
  }

  private purgeExpired(): void {
    const now = Date.now();
    for (const [key, value] of this.sessions) {
      if (value.expiresAt.getTime() <= now) {
        this.sessions.delete(key);
      }
    }
  }
}
