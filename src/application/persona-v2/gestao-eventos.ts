import { createHash, randomUUID } from "node:crypto";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import {
  GESTAO_F06_EVENT_NAME_RE,
  GESTAO_F06_FILE_MAX_BYTES,
  GESTAO_F06_JSON_BYTES,
  GESTAO_F06_MAX_FILES,
  GESTAO_F06_REVIEW_TTL_MS,
  GESTAO_F06_TOTAL_FILES_MAX_BYTES,
  classifyEventContent,
  jsonUtf8Bytes,
  toAnexoMeta,
  type GestaoEventoConteudo,
  type GestaoEventoEmissao,
  type GestaoEventoPrevia,
} from "../../domain/persona-v2/gestao/eventos.js";
import type {
  GestaoEventosHubPort,
  GestaoEventosSessionPort,
} from "../../domain/ports/gestao-eventos.port.js";

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isUuid = (value: string): boolean => uuidRe.test(value);

const fingerprintContent = (content: GestaoEventoConteudo): string => {
  const attachments = content.attachments.map((attachment) => ({
    fieldName: attachment.fieldName,
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    sha256: createHash("sha256").update(attachment.bytes).digest("hex"),
  }));
  return createHash("sha256")
    .update(
      JSON.stringify({
        eventName: content.eventName,
        payload: content.payload,
        attachments,
      }),
      "utf8",
    )
    .digest("hex");
};

interface StoredReview {
  readonly reviewId: string;
  readonly clientId: string;
  readonly content: GestaoEventoConteudo;
  readonly contentHash: string;
  readonly previa: GestaoEventoPrevia;
  readonly expiresAtMs: number;
  consumedAttemptId: string | null;
}

interface StoredAttempt {
  readonly attemptId: string;
  readonly clientId: string;
  readonly contentHash: string;
  readonly emissao: GestaoEventoEmissao;
}

export class GestaoEventos {
  /**
   * Reviews and conferir live in this process only. Restart loses them (503).
   * Not F05 persisted subscriptions and not a hub replica store.
   */
  private readonly reviews = new Map<string, StoredReview>();
  private readonly attempts = new Map<string, StoredAttempt>();

  constructor(
    private readonly sessions: GestaoEventosSessionPort,
    private readonly hub: GestaoEventosHubPort,
    private readonly now: () => Date = () => new Date(),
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
    return actor.id;
  }

  async preview(accessToken: string, content: GestaoEventoConteudo): Promise<GestaoEventoPrevia> {
    const clientId = this.requireClient(accessToken);
    this.assertContent(content);
    const classification = classifyEventContent(
      content.payload,
      content.attachments.map(toAnexoMeta),
    );
    if (!classification.allowed || classification.kind !== "open_instance_notification") {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        classification.kind === "open_instance_notification"
          ? "Evento recusado."
          : this.refuseMessage(classification.kind),
      );
    }
    const audience = await this.hub.previewAudience(clientId, content.eventName);
    const nowMs = this.now().getTime();
    const reviewId = randomUUID();
    const previa: GestaoEventoPrevia = {
      reviewId,
      eventName: content.eventName,
      classification,
      audience,
      attachmentCount: content.attachments.length,
      expiresAt: new Date(nowMs + GESTAO_F06_REVIEW_TTL_MS).toISOString(),
      deliveryClaimed: false,
    };
    this.reviews.set(reviewId, {
      reviewId,
      clientId,
      content,
      contentHash: fingerprintContent(content),
      previa,
      expiresAtMs: nowMs + GESTAO_F06_REVIEW_TTL_MS,
      consumedAttemptId: null,
    });
    return previa;
  }

  readReview(accessToken: string, reviewId: string): GestaoEventoPrevia {
    const clientId = this.requireClient(accessToken);
    const stored = this.requireReview(reviewId, clientId, false);
    return stored.previa;
  }

  async confirm(
    accessToken: string,
    input: {
      readonly reviewId: string;
      readonly attemptId: string;
      readonly idempotencyKey?: string;
    },
  ): Promise<GestaoEventoEmissao> {
    const clientId = this.requireClient(accessToken);
    if (!isUuid(input.attemptId) || !isUuid(input.reviewId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "Identificador inválido.");
    }
    const stored = this.requireReview(input.reviewId, clientId, true);
    const previous = this.attempts.get(input.attemptId);
    if (previous) {
      if (previous.clientId !== clientId || previous.contentHash !== stored.contentHash) {
        throw new GestaoFailure(
          "GESTAO_VERSION_CONFLICT",
          409,
          randomUUID(),
          "Esta tentativa já foi usada com outro conteúdo.",
        );
      }
      return previous.emissao;
    }
    if (stored.consumedAttemptId !== null && stored.consumedAttemptId !== input.attemptId) {
      throw new GestaoFailure(
        "GESTAO_VERSION_CONFLICT",
        409,
        randomUUID(),
        "Esta prévia já foi confirmada. Use conferir com a tentativa original.",
      );
    }
    const published = await this.hub.publish({
      clientId,
      eventName: stored.content.eventName,
      payload: stored.content.payload,
      attachments: stored.content.attachments,
      ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
    });
    const emissao: GestaoEventoEmissao = {
      kind: "emissao_local",
      eventId: published.eventId,
      eventName: published.eventName,
      localRecipients: published.localRecipients,
      instanceScope: "this_instance",
      deliveryClaimed: false,
      idempotentReplay: published.idempotentReplay,
      nextAction: "conferir",
      attemptId: input.attemptId,
    };
    stored.consumedAttemptId = input.attemptId;
    this.attempts.set(input.attemptId, {
      attemptId: input.attemptId,
      clientId,
      contentHash: stored.contentHash,
      emissao,
    });
    return emissao;
  }

  conferir(accessToken: string, attemptId: string): GestaoEventoEmissao {
    const clientId = this.requireClient(accessToken);
    if (!isUuid(attemptId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "attemptId inválido.");
    }
    const stored = this.attempts.get(attemptId);
    if (stored === undefined) {
      throw new GestaoFailure(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        randomUUID(),
        "Não foi possível conferir esta tentativa neste processo. Nenhum evento extra foi emitido.",
      );
    }
    if (stored.clientId !== clientId) {
      throw new GestaoFailure(
        "GESTAO_OUTCOME_UNKNOWN",
        503,
        randomUUID(),
        "Não foi possível conferir esta tentativa neste processo. Nenhum evento extra foi emitido.",
      );
    }
    return stored.emissao;
  }

  private requireReview(reviewId: string, clientId: string, forConfirm: boolean): StoredReview {
    const stored = this.reviews.get(reviewId);
    if (!stored) {
      throw new GestaoFailure(
        forConfirm ? "GESTAO_FORBIDDEN" : "GESTAO_VALIDATION",
        forConfirm ? 403 : 400,
        randomUUID(),
        "Prévia ausente ou expirada.",
      );
    }
    if (stored.clientId !== clientId) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Outra conta não confirma esta prévia.",
      );
    }
    if (this.now().getTime() > stored.expiresAtMs) {
      this.reviews.delete(reviewId);
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "A prévia expirou. Nenhuma emissão foi feita.",
      );
    }
    return stored;
  }

  private assertContent(content: GestaoEventoConteudo): void {
    if (!GESTAO_F06_EVENT_NAME_RE.test(content.eventName)) {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "O nome do evento deve começar com client:custom. e usar só letras, números, ponto, dois-pontos, sublinhado ou hífen.",
      );
    }
    let payloadBytes: number;
    try {
      payloadBytes = jsonUtf8Bytes(content.payload);
    } catch {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "O payload precisa ser JSON serializável.",
      );
    }
    if (payloadBytes > GESTAO_F06_JSON_BYTES) {
      throw new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), this.limitMessage());
    }
    if (content.attachments.length > GESTAO_F06_MAX_FILES) {
      throw new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), this.limitMessage());
    }
    let total = 0;
    for (const attachment of content.attachments) {
      total += attachment.sizeBytes;
      if (
        attachment.sizeBytes > GESTAO_F06_FILE_MAX_BYTES ||
        total > GESTAO_F06_TOTAL_FILES_MAX_BYTES
      ) {
        throw new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), this.limitMessage());
      }
      if (attachment.bytes.length !== attachment.sizeBytes) {
        throw new GestaoFailure(
          "GESTAO_VALIDATION",
          400,
          randomUUID(),
          "O tamanho do anexo não confere. Nenhum evento foi emitido.",
        );
      }
    }
  }

  private refuseMessage(
    kind: Exclude<GestaoEventoPrevia["classification"]["kind"], "open_instance_notification">,
  ): string {
    switch (kind) {
      case "secret":
        return "Publicação aberta não aceita segredos. Remova credenciais do conteúdo. Nenhum evento foi emitido.";
      case "business_data":
        return "Publicação aberta não aceita dados de negócio. Ajuste o conteúdo. Nenhum evento foi emitido.";
      case "remote_instruction":
        return "Conteúdo remoto ou instrução extraída foi recusado. Nenhum evento foi emitido.";
      case "unsafe_attachment":
        return "Anexo recusado pelo tipo ou nome. Nenhum evento foi emitido.";
    }
  }

  private limitMessage(): string {
    return "O evento excede o limite desta rota. Reduza o JSON ou os anexos. Campos não sensíveis foram preservados na prévia vigente. Nenhum evento foi emitido.";
  }
}
