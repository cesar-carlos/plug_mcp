import { createHash, randomUUID } from "node:crypto";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import {
  GESTAO_HUB_CLIENT_TOKEN_MAX,
  isCimdPublicId,
  type GestaoCredencialHub,
  type GestaoFonteImpacto,
  type GestaoManutencaoFonteResultado,
  type GestaoRevogacaoResultado,
  type GestaoSaidaItem,
  type GestaoSaidaLote,
  type GestaoAgenteCliente,
  type GestaoAcessoItemOutcome,
} from "../../domain/persona-v2/gestao/manutencao.js";
import type {
  GestaoAcessoSessionPort,
  GestaoFonteManutencaoRecord,
  GestaoFonteManutencaoStore,
  GestaoH02AccessWriterPort,
  GestaoHubCredentialPort,
  GestaoM04FonteVerifyPort,
} from "../../domain/ports/gestao-acesso-manutencao.port.js";

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isUuid = (value: string): boolean => uuidRe.test(value);

interface LeaveAttemptRecord {
  readonly attemptId: string;
  readonly clientId: string;
  readonly contentHash: string;
  readonly lote: GestaoSaidaLote;
}

const fingerprint = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex").slice(0, 16);

export class GestaoAcessoManutencao {
  /**
   * Replay/conferir de saída nesta fatia: Map em memória do processo.
   * Reinício perde a tentativa (HTTP 503). Não é tombstone durável nem store V22.
   */
  private readonly leaveAttempts = new Map<string, LeaveAttemptRecord>();

  constructor(
    private readonly sessions: GestaoAcessoSessionPort,
    private readonly cycle: GestaoH02AccessWriterPort,
    private readonly hubCredential: GestaoHubCredentialPort,
    private readonly m04: GestaoM04FonteVerifyPort,
    private readonly fontes: GestaoFonteManutencaoStore,
  ) {}

  requireClient(accessToken: string): string {
    const actor = this.sessions.actor(accessToken);
    if (!actor) {
      throw new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), "Sessão ausente.");
    }
    if (actor.kind !== "client") {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Esta ação exige a conta Client escolhida.",
      );
    }
    this.assertNotCimd(actor.id);
    return actor.id;
  }

  requireOwner(accessToken: string): string {
    const actor = this.sessions.actor(accessToken);
    if (!actor) {
      throw new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), "Sessão ausente.");
    }
    if (actor.kind !== "owner") {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Esta ação exige o proprietário do agente.",
      );
    }
    return actor.id;
  }

  async impact(
    accessToken: string,
    agentIds: readonly string[],
  ): Promise<readonly GestaoFonteImpacto[]> {
    const clientId = this.requireClient(accessToken);
    const unique = this.normalizeAgentIds(agentIds);
    const fontes = await this.fontes.listByClient(clientId);
    return fontes
      .filter((fonte) => unique.includes(fonte.agentId))
      .map((fonte) => this.toImpact(fonte, true));
  }

  async leave(
    accessToken: string,
    input: { readonly agentId: string; readonly attemptId: string },
  ): Promise<GestaoSaidaLote> {
    return this.leaveMany(accessToken, { agentIds: [input.agentId], attemptId: input.attemptId });
  }

  async leaveMany(
    accessToken: string,
    input: { readonly agentIds: readonly string[]; readonly attemptId: string },
  ): Promise<GestaoSaidaLote> {
    const clientId = this.requireClient(accessToken);
    if (!isUuid(input.attemptId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "attemptId inválido.");
    }
    const unique = this.normalizeAgentIds(input.agentIds);
    const contentHash = fingerprint([...unique].sort().join(","));
    const previous = this.leaveAttempts.get(input.attemptId);
    if (previous) {
      if (previous.clientId !== clientId || previous.contentHash !== contentHash) {
        throw new GestaoFailure(
          "GESTAO_VERSION_CONFLICT",
          409,
          randomUUID(),
          "Esta tentativa já foi usada com outro conteúdo.",
        );
      }
      return {
        ...previous.lote,
        nextAction: "conferir",
      };
    }
    const before = new Set(await this.cycle.listApprovedAgentIds(clientId));
    const hub = await this.cycle.leave({ clientId, agentIds: unique });
    const remaining = new Set(hub.remainingAgentIds);
    const fontes = await this.fontes.listByClient(clientId);
    const items: GestaoSaidaItem[] = unique.map((agentId) => {
      const impact = fontes
        .filter((fonte) => fonte.agentId === agentId)
        .map((fonte) => this.toImpact(fonte, !remaining.has(agentId)));
      let outcome: GestaoAcessoItemOutcome;
      if (!before.has(agentId)) {
        outcome = "absent";
      } else if (remaining.has(agentId)) {
        outcome = "inconclusive";
      } else {
        outcome = "removed";
      }
      return {
        kind: "saida",
        agentId,
        outcome,
        impact,
        trainingPreserved: true,
      };
    });
    const lote: GestaoSaidaLote = {
      kind: "saida_lote",
      attemptId: input.attemptId,
      items,
      resent: false,
      hubMessageIsProof: false,
      hubMessage: hub.hubMessage,
      nextAction: "nenhuma",
    };
    this.leaveAttempts.set(input.attemptId, {
      attemptId: input.attemptId,
      clientId,
      contentHash,
      lote,
    });
    return lote;
  }

  conferirLeave(accessToken: string, attemptId: string): GestaoSaidaLote {
    const clientId = this.requireClient(accessToken);
    const previous = this.leaveAttempts.get(attemptId);
    if (previous?.clientId !== clientId) {
      throw new GestaoFailure(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        randomUUID(),
        "O resultado desta tentativa ainda não está confirmado.",
      );
    }
    return { ...previous.lote, nextAction: "conferir" };
  }

  async readHubCredential(accessToken: string, agentId: string): Promise<GestaoCredencialHub> {
    const clientId = this.requireClient(accessToken);
    this.assertAgentId(agentId);
    const approved = await this.cycle.hasApprovedAccess(clientId, agentId);
    if (!approved) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Cadastro aprovado não concede acesso ao agente.",
      );
    }
    const { value } = await this.hubCredential.read(clientId, agentId);
    return {
      kind: "credencial_hub",
      agentId,
      present: value !== null,
      value,
      fillsSource: false,
    };
  }

  async writeHubCredential(
    accessToken: string,
    agentId: string,
    clientToken: string | null,
  ): Promise<GestaoCredencialHub> {
    const clientId = this.requireClient(accessToken);
    this.assertAgentId(agentId);
    const approved = await this.cycle.hasApprovedAccess(clientId, agentId);
    if (!approved) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Só o par aprovado pode gravar a credencial do hub.",
      );
    }
    if (clientToken !== null && clientToken.length > GESTAO_HUB_CLIENT_TOKEN_MAX) {
      throw new GestaoFailure(
        "GESTAO_LIMIT_EXCEEDED",
        413,
        randomUUID(),
        "A credencial do hub excede 512 caracteres.",
      );
    }
    const normalized = clientToken === "" ? null : clientToken;
    const { value } = await this.hubCredential.write(clientId, agentId, normalized);
    return {
      kind: "credencial_hub",
      agentId,
      present: value !== null,
      value,
      fillsSource: false,
    };
  }

  async listAgentClients(
    accessToken: string,
    agentId: string,
  ): Promise<readonly GestaoAgenteCliente[]> {
    const ownerUserId = this.requireOwner(accessToken);
    this.assertAgentId(agentId);
    return this.cycle.listApprovedClients(ownerUserId, agentId);
  }

  async revoke(
    accessToken: string,
    input: { readonly agentId: string; readonly clientId: string },
  ): Promise<GestaoRevogacaoResultado> {
    const ownerUserId = this.requireOwner(accessToken);
    this.assertAgentId(input.agentId);
    this.assertNotCimd(input.clientId);
    if (!isUuid(input.clientId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "clientId inválido.");
    }
    const { outcome } = await this.cycle.revoke({
      ownerUserId,
      agentId: input.agentId,
      clientId: input.clientId,
    });
    if (outcome === "forbidden") {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Agente de outro proprietário.",
      );
    }
    return {
      kind: "revogacao",
      agentId: input.agentId,
      clientId: input.clientId,
      outcome,
      trainingPreserved: true,
    };
  }

  async rotateFonte(
    accessToken: string,
    input: {
      readonly personaId: string;
      readonly sourceId: string;
      readonly expectedVersion: number;
      readonly technicalToken: string;
    },
  ): Promise<GestaoManutencaoFonteResultado> {
    const clientId = this.requireClient(accessToken);
    const current = await this.requireFonte(input.personaId, input.sourceId, input.expectedVersion);
    if (current.clientId !== clientId) {
      throw new GestaoFailure(
        "GESTAO_ACCOUNT_MISMATCH",
        403,
        randomUUID(),
        "A rotação não troca a conta da fonte.",
      );
    }
    const verified = await this.m04.verify({
      sourceId: current.sourceId,
      expectedClientId: current.clientId,
      identityHash: current.identityHash,
      dialect: current.dialect,
      technicalToken: input.technicalToken,
    });
    if (verified.observedClientId !== current.clientId) {
      throw new GestaoFailure(
        "GESTAO_ACCOUNT_MISMATCH",
        403,
        randomUUID(),
        "A conta observada na verificação não é a da fonte.",
      );
    }
    if (verified.identityHash !== current.identityHash) {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        409,
        randomUUID(),
        "A identidade física divergiu. Use substituição.",
      );
    }
    await this.fontes.save({
      ...current,
      authorizationVersion: current.authorizationVersion + 1,
      technicalTokenFingerprint: fingerprint(input.technicalToken),
    });
    return {
      kind: "manutencao_fonte",
      action: "rotate",
      sourceId: current.sourceId,
      replacementSourceId: null,
      trainingPreserved: current.trained,
      identityUnchanged: true,
      accountUnchanged: true,
    };
  }

  /**
   * Nesta fatia recover reutiliza rotate (mesma conta e identidade via M04).
   * Não mistura recover=rotate com tombstone/suspensão; recuperação distinta fica fora.
   */
  async recoverFonte(
    accessToken: string,
    input: {
      readonly personaId: string;
      readonly sourceId: string;
      readonly expectedVersion: number;
      readonly technicalToken: string;
    },
  ): Promise<GestaoManutencaoFonteResultado> {
    return this.rotateFonte(accessToken, input).then((result) => ({
      ...result,
      action: "recover",
    }));
  }

  async replaceFonte(
    accessToken: string,
    input: {
      readonly personaId: string;
      readonly sourceId: string;
      readonly expectedVersion: number;
      readonly technicalToken: string;
      readonly identityHash: string;
    },
  ): Promise<GestaoManutencaoFonteResultado> {
    const clientId = this.requireClient(accessToken);
    const current = await this.requireFonte(input.personaId, input.sourceId, input.expectedVersion);
    if (current.clientId !== clientId) {
      throw new GestaoFailure(
        "GESTAO_ACCOUNT_MISMATCH",
        403,
        randomUUID(),
        "A substituição não transfere a fonte para outra conta.",
      );
    }
    const verified = await this.m04.verify({
      sourceId: current.sourceId,
      expectedClientId: current.clientId,
      identityHash: input.identityHash,
      dialect: current.dialect,
      technicalToken: input.technicalToken,
    });
    if (verified.observedClientId !== current.clientId) {
      throw new GestaoFailure(
        "GESTAO_ACCOUNT_MISMATCH",
        403,
        randomUUID(),
        "A conta observada na verificação não é a da fonte.",
      );
    }
    const replacementId = randomUUID();
    await this.fontes.save({
      ...current,
      sourceId: replacementId,
      identityHash: verified.identityHash,
      trained: false,
      hasPublications: false,
      hasRegistrationReceipt: false,
      authorizationVersion: 1,
      technicalTokenFingerprint: fingerprint(input.technicalToken),
    });
    return {
      kind: "manutencao_fonte",
      action: "replace",
      sourceId: current.sourceId,
      replacementSourceId: replacementId,
      trainingPreserved: false,
      identityUnchanged: verified.identityHash === current.identityHash,
      accountUnchanged: true,
    };
  }

  async deleteFonte(
    accessToken: string,
    input: {
      readonly personaId: string;
      readonly sourceId: string;
      readonly expectedVersion: number;
      readonly confirmedSourceId: string;
    },
  ): Promise<GestaoManutencaoFonteResultado> {
    const clientId = this.requireClient(accessToken);
    if (input.confirmedSourceId !== input.sourceId) {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "Confirme o identificador do cadastro a excluir.",
      );
    }
    const current = await this.requireFonte(input.personaId, input.sourceId, input.expectedVersion);
    if (current.clientId !== clientId) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Fonte indisponível.");
    }
    if (current.hasPublications || current.trained) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Dependências de treinamento continuam protegidas.",
      );
    }
    await this.fontes.delete(input.personaId, input.sourceId);
    return {
      kind: "manutencao_fonte",
      action: "delete",
      sourceId: current.sourceId,
      replacementSourceId: null,
      trainingPreserved: current.trained,
      identityUnchanged: true,
      accountUnchanged: true,
    };
  }

  private async requireFonte(
    personaId: string,
    sourceId: string,
    expectedVersion: number,
  ): Promise<GestaoFonteManutencaoRecord> {
    if (!isUuid(personaId) || !isUuid(sourceId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "Identificador inválido.");
    }
    const current = await this.fontes.get(personaId, sourceId);
    if (!current) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Fonte indisponível.");
    }
    if (current.authorizationVersion !== expectedVersion) {
      throw new GestaoFailure(
        "GESTAO_VERSION_CONFLICT",
        409,
        randomUUID(),
        "Recarregue a revisão da fonte.",
      );
    }
    return current;
  }

  private normalizeAgentIds(agentIds: readonly string[]): readonly string[] {
    if (agentIds.length < 1 || agentIds.length > 100) {
      throw new GestaoFailure(
        "GESTAO_LIMIT_EXCEEDED",
        413,
        randomUUID(),
        "Informe de 1 a 100 agentes.",
      );
    }
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const agentId of agentIds) {
      this.assertAgentId(agentId);
      if (seen.has(agentId)) {
        continue;
      }
      seen.add(agentId);
      unique.push(agentId);
    }
    return unique;
  }

  private assertAgentId(agentId: string): void {
    this.assertNotCimd(agentId);
    if (!isUuid(agentId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "agentId inválido.");
    }
  }

  private assertNotCimd(value: string): void {
    if (isCimdPublicId(value)) {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "Identidade CIMD I02 não é cadastro público nem acesso ao agente.",
      );
    }
  }

  private toImpact(fonte: GestaoFonteManutencaoRecord, blocked: boolean): GestaoFonteImpacto {
    return {
      sourceId: fonte.sourceId,
      name: fonte.name,
      trained: fonte.trained,
      blockedByLeave: blocked,
    };
  }
}
