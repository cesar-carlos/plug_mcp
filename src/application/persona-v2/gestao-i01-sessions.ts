import { randomUUID } from "node:crypto";
import type { GestaoWebSessions } from "./gestao-web-sessions.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type {
  GestaoPedidoAccount,
  GestaoPedidoActor,
  GestaoPedidoSessionPort,
} from "../../domain/ports/gestao-access-cycle.port.js";
import type { GestaoAccountRefResolvePort } from "../../domain/ports/gestao-fonte-account.port.js";
import type { AdministrativeSessionPort } from "../../domain/ports/persona-v2.port.js";
import type { GestaoUserSessionPort } from "../../domain/ports/gestao-web.port.js";

export type GestaoI01AccountStatus = GestaoPedidoAccount["status"];

export interface GestaoI01SessionBridgeInput {
  readonly now: () => Date;
  readonly gestao: GestaoWebSessions;
  readonly clientSessions: AdministrativeSessionPort;
  readonly userSessions: GestaoUserSessionPort;
  readonly accountStatus?: (clientId: string) => GestaoI01AccountStatus;
  readonly displayName: (id: string) => string;
}

/**
 * Maps M02 cookies onto the M03 session port. Token lookup is per accountRef.
 */
export class GestaoI01SessionBridge
  implements GestaoPedidoSessionPort, GestaoAccountRefResolvePort
{
  constructor(private readonly deps: GestaoI01SessionBridgeInput) {}

  require(sessionId: string, perfil: "cliente" | "gestao"): Promise<GestaoPedidoActor> {
    if (perfil === "gestao") {
      const session = this.deps.userSessions.find(sessionId, this.deps.now());
      if (!session) {
        return Promise.reject(this.auth());
      }
      return Promise.resolve({
        sessionId,
        perfil,
        subjectId: session.userId,
        clientId: null,
        userId: session.userId,
        accountRef: null,
        displayName: this.deps.displayName(session.userId),
        hubAccessToken: session.accessToken,
      });
    }
    const session = this.deps.clientSessions.find(sessionId, this.deps.now());
    if (!session) {
      return Promise.reject(this.auth());
    }
    return Promise.resolve({
      sessionId,
      perfil,
      subjectId: session.owner.hubClientId,
      clientId: session.owner.hubClientId,
      userId: null,
      accountRef: session.owner.hubClientId,
      displayName: this.deps.displayName(session.owner.hubClientId),
      hubAccessToken: session.accessToken,
    });
  }

  async resolveAccount(actor: GestaoPedidoActor, ref: string): Promise<GestaoPedidoAccount> {
    if (actor.perfil !== "cliente") {
      throw this.auth();
    }
    const resolved = await this.deps.gestao.resolveAccount(actor.sessionId, ref);
    if (!resolved) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Conta fora da sessão. Uma conta não substitui outra automaticamente.",
      );
    }
    const status =
      this.deps.accountStatus?.(resolved.clientId) ?? (resolved.active ? "active" : "unknown");
    return {
      accountRef: resolved.accountRef,
      clientId: resolved.clientId,
      displayName: this.deps.displayName(resolved.clientId),
      hubAccessToken: resolved.accessToken,
      status,
      own: resolved.clientId === actor.clientId,
    };
  }

  async resolve(
    ownerSessionId: string,
    accountRef: string,
  ): ReturnType<GestaoAccountRefResolvePort["resolve"]> {
    const resolved = await this.deps.gestao.resolveAccount(ownerSessionId, accountRef);
    if (!resolved) {
      return null;
    }
    return {
      accountRef: resolved.accountRef,
      clientId: resolved.clientId,
      active:
        resolved.active && (this.deps.accountStatus?.(resolved.clientId) ?? "active") === "active",
    };
  }

  private auth(): GestaoFailure {
    return new GestaoFailure(
      "GESTAO_AUTH_REQUIRED",
      401,
      randomUUID(),
      "Perfil incorreto. A troca de perfil descarta a resposta anterior.",
    );
  }
}
