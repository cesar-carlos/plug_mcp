import { randomUUID } from "node:crypto";
import type {
  GestaoAgentSessao,
  GestaoAgenteOriginal,
  GestaoContinuacao,
  GestaoF10Clock,
  GestaoInstalacaoMotivo,
  GestaoLoginInstalacao,
  GestaoOwnerSessao,
  GestaoPerfilInstalacao,
  GestaoRecuperacaoResultado,
  GestaoRegistroInstalacao,
  GestaoRotacaoResultado,
} from "../../domain/persona-v2/gestao/instalacao.js";
import { GESTAO_F10_CONTINUATION_TTL_MS } from "../../domain/persona-v2/gestao/instalacao.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type { GestaoInstalacaoHubPort } from "../../domain/ports/gestao-instalacao.port.js";

interface StoredContinuation {
  readonly continuationId: string;
  readonly agentId: string;
  readonly ownerUserId: string;
  readonly expectedInstallationVersion: number;
  readonly action: "recuperar_instalacao";
  readonly expiresAtMs: number;
  estado: "pendente" | "rotacionada" | "expirada";
  lastInstallationId: string | null;
  lastOutcome: GestaoRotacaoResultado | null;
}

export interface GestaoRecoverBody {
  readonly continuationId: string;
  readonly password: string;
  readonly installationId?: string;
  readonly installationSecret?: string;
  readonly expectedInstallationVersion: number;
  readonly provisional?: { readonly agentId: string; readonly secret: string };
}

export interface GestaoLoginBody {
  readonly email: string;
  readonly password: string;
  readonly agentId: string;
  readonly installationId?: string;
  readonly installationSecret?: string;
}

export interface GestaoProfileBody {
  readonly expectedProfileVersion: number;
  readonly name: string;
}

function fail(
  code: GestaoFailure["code"],
  status: GestaoFailure["httpStatus"],
  message: string,
  motivo?: GestaoInstalacaoMotivo,
): never {
  throw new GestaoInstalacaoFailure(code, status, randomUUID(), message, motivo);
}

export class GestaoInstalacaoFailure extends GestaoFailure {
  constructor(
    code: GestaoFailure["code"],
    httpStatus: GestaoFailure["httpStatus"],
    supportId: string,
    message: string,
    readonly motivo?: GestaoInstalacaoMotivo,
  ) {
    super(code, httpStatus, supportId, message);
    this.name = "GestaoInstalacaoFailure";
  }
}

/**
 * Isolated F10 use case. Installation keys stay on the installation.
 * MCP never generates, logs or persists installationSecret.
 * F02 source recover is a different route and is not implemented here.
 */
export class GestaoInstalacao {
  private readonly continuations = new Map<string, StoredContinuation>();

  constructor(
    private readonly hub: GestaoInstalacaoHubPort,
    private readonly clock: GestaoF10Clock = { now: () => new Date() },
  ) {}

  storedSecrets(): readonly string[] {
    return [];
  }

  async proposeContinuation(accessToken: string, agentId: string): Promise<GestaoContinuacao> {
    const owner = await this.requireOwner(accessToken);
    const original = await this.requireOwned(owner.userId, agentId);
    const now = this.clock.now().getTime();
    const stored: StoredContinuation = {
      continuationId: randomUUID(),
      agentId: original.agentId,
      ownerUserId: owner.userId,
      expectedInstallationVersion: original.installationVersion,
      action: "recuperar_instalacao",
      expiresAtMs: now + GESTAO_F10_CONTINUATION_TTL_MS,
      estado: "pendente",
      lastInstallationId: null,
      lastOutcome: null,
    };
    this.continuations.set(stored.continuationId, stored);
    return this.toPublic(stored, false);
  }

  async recover(
    accessToken: string,
    agentId: string,
    body: GestaoRecoverBody,
  ): Promise<GestaoRecuperacaoResultado> {
    const owner = await this.requireOwner(accessToken);
    if (!(await this.hub.reauthenticateOwner(owner.userId, body.password))) {
      fail("GESTAO_FORBIDDEN", 403, "Reautenticação do proprietário recusada.");
    }
    const stored = this.requireContinuation(body.continuationId, owner.userId, agentId);
    if (stored.expectedInstallationVersion !== body.expectedInstallationVersion) {
      fail(
        "GESTAO_VERSION_CONFLICT",
        409,
        "Versão da instalação divergente.",
        "instalacao_alterada",
      );
    }
    const original = await this.requireOwned(owner.userId, agentId);
    if (original.reserved) {
      fail("GESTAO_VERSION_CONFLICT", 409, "Reserva ou sessão ativa no hub.", "reserva_ativa");
    }
    const proofId = body.installationId?.trim();
    const proofSecret = body.installationSecret?.trim();
    if (!proofId || !proofSecret) {
      stored.estado = "pendente";
      return {
        kind: "pendente",
        continuationId: stored.continuationId,
        agentId,
        expectedInstallationVersion: stored.expectedInstallationVersion,
        motivo: "prova_instalacao_ausente",
        cooperacaoAgente: false,
        rotated: false,
        registered: false,
        provisionalCleanup: "not_requested",
      };
    }
    if (
      stored.estado === "rotacionada" &&
      stored.lastInstallationId === proofId &&
      stored.lastOutcome
    ) {
      return stored.lastOutcome;
    }
    if (stored.estado === "rotacionada") {
      fail(
        "GESTAO_VERSION_CONFLICT",
        409,
        "Não iniciar outra rotação após confirmação.",
        "instalacao_alterada",
      );
    }
    const recovered = await this.hub.recoverInstallation({
      agentId,
      ownerUserId: owner.userId,
      password: body.password,
      installationId: proofId,
      installationSecret: proofSecret,
      expectedInstallationVersion: stored.expectedInstallationVersion,
      ...(body.provisional ? { provisional: body.provisional } : {}),
    });
    if (typeof recovered === "string") {
      if (recovered === "reserva_ativa") {
        fail("GESTAO_VERSION_CONFLICT", 409, "Reserva ou sessão ativa no hub.", "reserva_ativa");
      }
      if (recovered === "instalacao_alterada") {
        fail(
          "GESTAO_VERSION_CONFLICT",
          409,
          "Versão da instalação divergente.",
          "instalacao_alterada",
        );
      }
      fail("GESTAO_FORBIDDEN", 403, "Propriedade ou conta inativa.");
    } else {
      stored.estado = "rotacionada";
      stored.lastInstallationId = recovered.installationId;
      stored.lastOutcome = {
        kind: "rotacao",
        agentId: recovered.agentId,
        installationId: recovered.installationId,
        installationVersion: recovered.installationVersion,
        rotated: true,
        registered: false,
        profileSynced: false,
        sourceUsageRestored: false,
        provisionalCleanup: recovered.provisionalCleanup,
      };
      return stored.lastOutcome;
    }
  }

  async conferir(
    accessToken: string,
    agentId: string,
    continuationId: string,
  ): Promise<GestaoRecuperacaoResultado | GestaoContinuacao> {
    const owner = await this.requireOwner(accessToken);
    const stored = this.requireContinuation(continuationId, owner.userId, agentId);
    if (stored.lastOutcome) {
      return stored.lastOutcome;
    }
    return this.toPublic(stored, false);
  }

  async login(body: GestaoLoginBody): Promise<GestaoLoginInstalacao> {
    const logged = await this.hub.loginInstallation({
      email: body.email,
      password: body.password,
      agentId: body.agentId,
      ...(body.installationId !== undefined ? { installationId: body.installationId } : {}),
      ...(body.installationSecret !== undefined
        ? { installationSecret: body.installationSecret }
        : {}),
    });
    if (typeof logged === "string") {
      fail("GESTAO_FORBIDDEN", 403, "Login da instalação recusado.");
    } else {
      const registration = await this.hub.readRegistration(body.agentId);
      return { agentId: logged.agentId, loggedIn: true, registered: registration.registered };
    }
  }

  async readRegistro(accessToken: string, agentId: string): Promise<GestaoRegistroInstalacao> {
    const agent = await this.requireAgent(accessToken, agentId);
    return this.hub.readRegistration(agent.agentId);
  }

  async patchPerfil(
    accessToken: string,
    agentId: string,
    body: GestaoProfileBody,
  ): Promise<GestaoPerfilInstalacao> {
    await this.requireAgent(accessToken, agentId);
    const patched = await this.hub.patchProfile(accessToken, {
      agentId,
      expectedProfileVersion: body.expectedProfileVersion,
      name: body.name,
    });
    if (patched === "identidade_nao_agent") {
      fail("GESTAO_FORBIDDEN", 403, "Identidade Agent exigida.", "identidade_nao_agent");
    }
    if (patched === "forbidden") {
      fail("GESTAO_FORBIDDEN", 403, "Identidade Agent divergente.");
    }
    if (patched === "revisao_perfil_antiga") {
      fail("GESTAO_VERSION_CONFLICT", 409, "Revisão do perfil antiga.", "revisao_perfil_antiga");
    }
    return patched;
  }

  private async requireOwner(accessToken: string): Promise<GestaoOwnerSessao> {
    const session = await this.hub.resolveOwnerSession(accessToken);
    if (!session) {
      fail("GESTAO_AUTH_REQUIRED", 401, "Sessão ausente.");
    }
    return session;
  }

  private async requireAgent(accessToken: string, agentId: string): Promise<GestaoAgentSessao> {
    const session = await this.hub.resolveAgentSession(accessToken);
    if (!session) {
      const owner = await this.hub.resolveOwnerSession(accessToken);
      if (owner) {
        fail("GESTAO_FORBIDDEN", 403, "Identidade Agent exigida.", "identidade_nao_agent");
      }
      fail("GESTAO_AUTH_REQUIRED", 401, "Sessão ausente.");
    }
    if (session.agentId !== agentId) {
      fail("GESTAO_FORBIDDEN", 403, "Identidade Agent divergente.");
    }
    return session;
  }

  private async requireOwned(userId: string, agentId: string): Promise<GestaoAgenteOriginal> {
    const original = await this.hub.readOwnedAgent(userId, agentId);
    if (original === "forbidden") {
      fail("GESTAO_FORBIDDEN", 403, "Agente original ausente ou de outro titular.");
    }
    if (original.status !== "active") {
      fail("GESTAO_FORBIDDEN", 403, "Agente inativo.");
    }
    return original;
  }

  private requireContinuation(
    continuationId: string,
    ownerUserId: string,
    agentId: string,
  ): StoredContinuation {
    const stored = this.continuations.get(continuationId);
    if (!stored) {
      fail("GESTAO_OUTCOME_UNKNOWN", 503, "Continuação ausente neste processo.");
    }
    if (stored.ownerUserId !== ownerUserId || stored.agentId !== agentId) {
      fail("GESTAO_FORBIDDEN", 403, "Continuação de outro titular.");
    }
    if (stored.expiresAtMs <= this.clock.now().getTime()) {
      stored.estado = "expirada";
      fail("GESTAO_FORBIDDEN", 403, "Continuação expirada.");
    }
    return stored;
  }

  private toPublic(stored: StoredContinuation, cooperacaoAgente: boolean): GestaoContinuacao {
    return {
      continuationId: stored.continuationId,
      agentId: stored.agentId,
      ownerUserId: stored.ownerUserId,
      expectedInstallationVersion: stored.expectedInstallationVersion,
      action: stored.action,
      expiresAt: new Date(stored.expiresAtMs).toISOString(),
      estado: stored.estado,
      cooperacaoAgente,
    };
  }
}
