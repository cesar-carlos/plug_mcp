import type {
  AdministrativeSession,
  AdministrativeSessionPort,
} from "../../../domain/ports/persona-v2.port.js";
import type { CryptoPort } from "../../../domain/ports/crypto.port.js";
import { MemoryOpaqueSessions } from "./opaque-sessions.js";

/** Hub JWT remains server-side, only a hash of the opaque browser ID is indexed. */
export class MemoryAdministrativeSessions implements AdministrativeSessionPort {
  private readonly inner: MemoryOpaqueSessions<AdministrativeSession>;

  constructor(crypto: CryptoPort, capacity = 1000) {
    this.inner = new MemoryOpaqueSessions(crypto, capacity);
  }

  create(session: AdministrativeSession): string {
    return this.inner.create(session);
  }

  find(opaqueId: string, now: Date): AdministrativeSession | null {
    return this.inner.find(opaqueId, now);
  }

  replace(opaqueId: string, session: AdministrativeSession, now: Date): boolean {
    return this.inner.replace(opaqueId, session, now);
  }

  remove(opaqueId: string): void {
    this.inner.remove(opaqueId);
  }
}
