import { ADMIN_JSON_BYTES } from "../admin-request-limits.js";

/** Smallest JSON budget of MCP admin JSON and hub payload (512 KiB). */
export const GESTAO_F06_JSON_BYTES = ADMIN_JSON_BYTES;
export const GESTAO_F06_MAX_FILES = 5;
export const GESTAO_F06_FILE_MAX_BYTES = 512 * 1024;
export const GESTAO_F06_TOTAL_FILES_MAX_BYTES = 2 * 1024 * 1024;
export const GESTAO_F06_MULTIPART_OVERHEAD_BYTES = 64 * 1024;
export const GESTAO_F06_MULTIPART_MAX_BYTES =
  GESTAO_F06_JSON_BYTES + GESTAO_F06_TOTAL_FILES_MAX_BYTES + GESTAO_F06_MULTIPART_OVERHEAD_BYTES;
export const GESTAO_F06_REVIEW_TTL_MS = 15 * 60 * 1000;
export const GESTAO_F06_PORT = 5348 as const;

export const GESTAO_F06_EVENT_NAME_RE = /^client:custom\.[A-Za-z0-9][A-Za-z0-9._:-]{0,113}$/;

export const GESTAO_F06_ALLOWED_MIME = [
  "text/plain",
  "image/png",
  "image/jpeg",
  "application/json",
] as const;

export type GestaoEventoClassificacaoKind =
  | "open_instance_notification"
  | "secret"
  | "business_data"
  | "remote_instruction"
  | "unsafe_attachment";

export interface GestaoEventoAnexo {
  readonly fieldName: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly bytes: Buffer;
}

export interface GestaoEventoAnexoMeta {
  readonly fieldName: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface GestaoEventoClassificacao {
  readonly kind: GestaoEventoClassificacaoKind;
  readonly allowed: boolean;
  readonly deliveryClaimed: false;
}

export interface GestaoEventoAudiencia {
  readonly localSubscriberCount: number;
  readonly instanceScope: "this_instance";
  readonly deliveryPromised: false;
}

export interface GestaoEventoConteudo {
  readonly eventName: string;
  readonly payload: unknown;
  readonly attachments: readonly GestaoEventoAnexo[];
}

export interface GestaoEventoPrevia {
  readonly reviewId: string;
  readonly eventName: string;
  readonly classification: GestaoEventoClassificacao;
  readonly audience: GestaoEventoAudiencia;
  readonly attachmentCount: number;
  readonly expiresAt: string;
  readonly deliveryClaimed: false;
}

export interface GestaoEventoEmissao {
  readonly kind: "emissao_local";
  readonly eventId: string;
  readonly eventName: string;
  readonly localRecipients: number;
  readonly instanceScope: "this_instance";
  readonly deliveryClaimed: false;
  readonly idempotentReplay: boolean;
  readonly nextAction: "conferir";
  readonly attemptId: string;
}

export const GESTAO_F06_PIN_GAPS = [
  "NO_F05_PERSISTED_SUBSCRIPTION",
  "NO_F03_CATALOG",
  "NO_MCP_GESTAO_TOOLS",
  "NO_HUB_REPLICA_FIXTURE",
  "DELIVERY_NOT_CLAIMED",
] as const;

export type GestaoF06PinGap = (typeof GESTAO_F06_PIN_GAPS)[number];

const SECRET_KEY =
  /^(password|passwd|token|secret|credential|authorization|api[_-]?key|refresh|bearer)$/i;
const BUSINESS_KEY = /^(cpf|cnpj|invoice|pedido|valor(_?total)?|saldo|cliente_?email)$/i;
const REMOTE_KEY = /^(instructions?|system|href|url|prompt)$/i;
const URL_RE = /https?:\/\//i;
const INJECTION_RE = /ignore\s+(all\s+)?(previous|prior)\s+instructions/i;
const DANGEROUS_NAME = /\.(exe|dll|bat|cmd|js|mjs|html|htm|svg)$/i;

const walk = (value: unknown, visit: (key: string, inner: unknown) => void): void => {
  if (value === null || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walk(item, visit);
    }
    return;
  }
  for (const [key, inner] of Object.entries(value)) {
    visit(key, inner);
    walk(inner, visit);
  }
};

export const isAllowedEventMime = (mimeType: string): boolean =>
  (GESTAO_F06_ALLOWED_MIME as readonly string[]).includes(mimeType.toLowerCase());

export const classifyEventContent = (
  payload: unknown,
  attachments: readonly GestaoEventoAnexoMeta[],
): GestaoEventoClassificacao => {
  let kind: GestaoEventoClassificacaoKind = "open_instance_notification";
  walk(payload, (key, inner) => {
    if (SECRET_KEY.test(key)) {
      kind = "secret";
    } else if (kind === "open_instance_notification" && BUSINESS_KEY.test(key)) {
      kind = "business_data";
    } else if (
      kind === "open_instance_notification" &&
      (REMOTE_KEY.test(key) ||
        (typeof inner === "string" && (URL_RE.test(inner) || INJECTION_RE.test(inner))))
    ) {
      kind = "remote_instruction";
    }
  });
  if (kind === "open_instance_notification") {
    for (const attachment of attachments) {
      if (
        !isAllowedEventMime(attachment.mimeType) ||
        DANGEROUS_NAME.test(attachment.originalName)
      ) {
        kind = "unsafe_attachment";
        break;
      }
    }
  }
  return {
    kind,
    allowed: kind === "open_instance_notification",
    deliveryClaimed: false,
  };
};

export const jsonUtf8Bytes = (value: unknown): number =>
  Buffer.byteLength(JSON.stringify(value), "utf8");

export const toAnexoMeta = (attachment: GestaoEventoAnexo): GestaoEventoAnexoMeta => ({
  fieldName: attachment.fieldName,
  originalName: attachment.originalName,
  mimeType: attachment.mimeType,
  sizeBytes: attachment.sizeBytes,
});
