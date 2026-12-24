import { randomUUID } from "node:crypto";
import {
  GESTAO_F05_AGENT_IDS_MAX,
  GESTAO_F05_AGENT_IDS_MIN,
  GESTAO_F05_VALIDITY_MS,
  type GestaoDesinscricaoResultado,
  type GestaoInscricaoResultado,
  type GestaoLeituraLocal,
  type GestaoLeituraLocalEstado,
  type GestaoNotificacaoAberta,
  type GestaoPwaPushKey,
  type GestaoTrocaContaResultado,
} from "../../domain/persona-v2/gestao/dispositivos.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type {
  GestaoDispositivosSessionPort,
  GestaoF05Clock,
  GestaoPwaHubPort,
} from "../../domain/ports/gestao-dispositivos.port.js";

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isUuid = (value: string): boolean => uuidRe.test(value);

function fail(
  code: GestaoFailure["code"],
  status: GestaoFailure["httpStatus"],
  message: string,
): never {
  throw new GestaoFailure(code, status, randomUUID(), message);
}

/**
 * Isolated F05 use case. Local-read snapshots live in process memory for the
 * Client session. They are not HTTP/Socket credentials and do not enable
 * traffic or effects. No service worker is registered here.
 */
export class GestaoDispositivos {
  private readonly snapshots = new Map<string, GestaoLeituraLocal>();
  private readonly localInstallations = new Map<string, string>();

  constructor(
    private readonly sessions: GestaoDispositivosSessionPort,
    private readonly hub: GestaoPwaHubPort,
    private readonly clock: GestaoF05Clock,
  ) {}

  requireClient(accessToken: string): string {
    const actor = this.sessions.actor(accessToken);
    if (!actor) {
      fail("GESTAO_AUTH_REQUIRED", 401, "Sessão ausente.");
    }
    if (actor.kind !== "client") {
      fail("GESTAO_FORBIDDEN", 403, "Esta ação exige a conta Client escolhida.");
    }
    return actor.id;
  }

  async issueLocalRead(
    accessToken: string,
    agentIds: readonly string[],
  ): Promise<GestaoLeituraLocal> {
    const clientId = this.requireClient(accessToken);
    const unique = this.normalizeAgentIds(agentIds);
    const grant = await this.hub.issueOfflineAuthorization(clientId, unique);
    if (grant.userId !== clientId) {
      fail("GESTAO_FORBIDDEN", 403, "A autorização local pertence a outra conta.");
    }
    const issued = Date.parse(grant.issuedAt);
    const expires = Date.parse(grant.expiresAt);
    if (!Number.isFinite(issued) || expires - issued !== GESTAO_F05_VALIDITY_MS) {
      fail("GESTAO_UNAVAILABLE", 503, "Validade da leitura local indisponível.");
    }
    const snapshot: GestaoLeituraLocal = {
      kind: "leitura_local",
      grant,
      validityHours: 24,
      purpose: "local-read",
      credential: false,
      enablesTraffic: false,
      enablesEffects: false,
    };
    this.snapshots.set(clientId, snapshot);
    return snapshot;
  }

  readLocalSnapshot(accessToken: string): GestaoLeituraLocalEstado {
    const clientId = this.requireClient(accessToken);
    const snapshot = this.snapshots.get(clientId);
    if (!snapshot) {
      return { kind: "ausente" };
    }
    if (this.clock.now().getTime() >= Date.parse(snapshot.grant.expiresAt)) {
      this.snapshots.delete(clientId);
      return { kind: "expirada", expiredAt: snapshot.grant.expiresAt };
    }
    return snapshot;
  }

  refuseTrafficOrEffect(accessToken: string): never {
    this.requireClient(accessToken);
    fail("GESTAO_FORBIDDEN", 403, "Autorização local não habilita tráfego nem efeitos.");
  }

  pushKey(accessToken: string): GestaoPwaPushKey {
    this.requireClient(accessToken);
    const key = this.hub.publicPushKey();
    return { enabled: key.enabled, publicKey: key.enabled ? key.publicKey : null };
  }

  async subscribe(
    accessToken: string,
    input: {
      readonly installationId: string;
      readonly consent: boolean;
      readonly endpoint: string;
      readonly p256dh: string;
      readonly auth: string;
    },
  ): Promise<GestaoInscricaoResultado> {
    const clientId = this.requireClient(accessToken);
    this.assertUuid(input.installationId, "installationId");
    if (input.consent !== true) {
      fail("GESTAO_FORBIDDEN", 403, "Consentimento explícito neste navegador é obrigatório.");
    }
    const availability = this.hub.publicPushKey();
    if (!availability.enabled) {
      fail("GESTAO_UNAVAILABLE", 503, "Notificações indisponíveis neste destino.");
    }
    await this.hub.subscribe({
      clientId,
      installationId: input.installationId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
    });
    this.localInstallations.set(clientId, input.installationId);
    return {
      kind: "inscricao",
      clientId,
      installationId: input.installationId,
      consentedInThisBrowser: true,
    };
  }

  async unsubscribe(
    accessToken: string,
    installationId: string,
  ): Promise<GestaoDesinscricaoResultado> {
    const clientId = this.requireClient(accessToken);
    this.assertUuid(installationId, "installationId");
    const had = this.localInstallations.get(clientId) === installationId;
    await this.hub.unsubscribe(clientId, installationId);
    if (had) {
      this.localInstallations.delete(clientId);
    }
    return {
      kind: "desinscricao",
      clientId,
      installationId,
      removed: had,
      pendingCancelled: true,
    };
  }

  async invalidateOnAccountChange(
    accessToken: string,
    installationId: string,
  ): Promise<GestaoTrocaContaResultado> {
    const clientId = this.requireClient(accessToken);
    this.assertUuid(installationId, "installationId");
    await this.hub.unsubscribe(clientId, installationId);
    this.snapshots.delete(clientId);
    this.localInstallations.delete(clientId);
    return {
      kind: "troca_conta",
      previousClientId: clientId,
      snapshotCleared: true,
      subscriptionInvalidated: true,
    };
  }

  openNotification(
    accessToken: string,
    input: { readonly eventId: string; readonly type: string; readonly clientId?: string },
  ): GestaoNotificacaoAberta {
    const clientId = this.requireClient(accessToken);
    if (input.clientId !== undefined && input.clientId !== clientId) {
      fail("GESTAO_ACCOUNT_MISMATCH", 403, "A notificação pertence a outra conta.");
    }
    if (input.type !== "access-approved" && input.type !== "access-revoked") {
      fail("GESTAO_VALIDATION", 400, "Tipo de notificação desconhecido.");
    }
    const snapshot = this.snapshots.get(clientId);
    if (snapshot && this.clock.now().getTime() >= Date.parse(snapshot.grant.expiresAt)) {
      this.snapshots.delete(clientId);
    }
    return {
      kind: "notificacao",
      eventId: input.eventId,
      type: input.type,
      privateData: false,
      effect: false,
    };
  }

  private normalizeAgentIds(agentIds: readonly string[]): readonly string[] {
    if (agentIds.length < GESTAO_F05_AGENT_IDS_MIN || agentIds.length > GESTAO_F05_AGENT_IDS_MAX) {
      fail("GESTAO_VALIDATION", 400, "Selecione de 1 a 100 IDs aprovados.");
    }
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const agentId of agentIds) {
      this.assertUuid(agentId, "agentId");
      if (seen.has(agentId)) {
        fail("GESTAO_VALIDATION", 400, "IDs repetidos não são aceitos.");
      }
      seen.add(agentId);
      unique.push(agentId);
    }
    return unique;
  }

  private assertUuid(value: string, field: string): void {
    if (!isUuid(value)) {
      fail("GESTAO_VALIDATION", 400, `${field} inválido.`);
    }
  }
}
