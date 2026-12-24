import { randomUUID } from "node:crypto";
import type { GestaoEventoAnexo } from "../../domain/persona-v2/gestao/eventos.js";
import {
  GESTAO_F06_FILE_MAX_BYTES,
  GESTAO_F06_MAX_FILES,
  GESTAO_F06_TOTAL_FILES_MAX_BYTES,
} from "../../domain/persona-v2/gestao/eventos.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";

export interface GestaoEventoMultipartParsed {
  readonly eventJson: string;
  readonly files: readonly GestaoEventoAnexo[];
}

const headerName = (headers: string, name: string): string | undefined => {
  const match = new RegExp(`(?:^|\\r\\n)${name}\\s*:\\s*([^\\r\\n]+)`, "i").exec(headers);
  const value = match?.[1]?.trim();
  return value === undefined || value === "" ? undefined : value;
};

const dispositionParam = (disposition: string, name: string): string | undefined => {
  const match = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i").exec(disposition);
  return match?.[1];
};

const limitMessage = (): string =>
  "O evento excede o limite desta rota. Reduza o JSON ou os anexos. Campos não sensíveis foram preservados na prévia vigente. Nenhum evento foi emitido.";

/**
 * Bounded multipart parser for F06. Memory only; cancelled or oversized bodies
 * never reach the hub publisher.
 */
export const parseGestaoEventMultipart = (
  contentType: string,
  body: Buffer,
): GestaoEventoMultipartParsed => {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundaryRaw = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (boundaryRaw === undefined || boundaryRaw.trim() === "") {
    throw new GestaoFailure(
      "GESTAO_VALIDATION",
      400,
      randomUUID(),
      "multipart/form-data exige boundary. Nenhum evento foi emitido.",
    );
  }
  const delimiter = Buffer.from(`--${boundaryRaw.trim()}`, "utf8");
  const parts: Buffer[] = [];
  let cursor = indexOfBuffer(body, delimiter, 0);
  if (cursor < 0) {
    throw new GestaoFailure(
      "GESTAO_VALIDATION",
      400,
      randomUUID(),
      "multipart inválido. Nenhum evento foi emitido.",
    );
  }
  cursor += delimiter.length;
  while (cursor < body.length) {
    if (body[cursor] === 45 && body[cursor + 1] === 45) {
      break;
    }
    if (body[cursor] === 13) {
      cursor += 1;
    }
    if (body[cursor] === 10) {
      cursor += 1;
    }
    const next = indexOfBuffer(body, delimiter, cursor);
    if (next < 0) {
      break;
    }
    let part = body.subarray(cursor, next);
    if (part.length >= 2 && part[part.length - 2] === 13 && part[part.length - 1] === 10) {
      part = part.subarray(0, part.length - 2);
    }
    parts.push(part);
    cursor = next + delimiter.length;
  }

  let eventJson: string | undefined;
  const files: GestaoEventoAnexo[] = [];
  let totalBytes = 0;
  for (const part of parts) {
    const split = indexOfBuffer(part, Buffer.from("\r\n\r\n", "utf8"), 0);
    if (split < 0) {
      continue;
    }
    const headers = part.subarray(0, split).toString("latin1");
    const payload = part.subarray(split + 4);
    const disposition = headerName(headers, "Content-Disposition") ?? "";
    const name = dispositionParam(disposition, "name");
    if (name === "event") {
      eventJson = payload.toString("utf8");
      continue;
    }
    if (name !== "files") {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "Só o campo event e anexos files são aceitos. Nenhum evento foi emitido.",
      );
    }
    if (files.length >= GESTAO_F06_MAX_FILES) {
      throw new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), limitMessage());
    }
    const filename = dispositionParam(disposition, "filename") ?? "unnamed";
    const mimeType = headerName(headers, "Content-Type") ?? "application/octet-stream";
    if (payload.length > GESTAO_F06_FILE_MAX_BYTES) {
      throw new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), limitMessage());
    }
    totalBytes += payload.length;
    if (totalBytes > GESTAO_F06_TOTAL_FILES_MAX_BYTES) {
      throw new GestaoFailure("GESTAO_LIMIT_EXCEEDED", 413, randomUUID(), limitMessage());
    }
    files.push({
      fieldName: "files",
      originalName: filename,
      mimeType,
      sizeBytes: payload.length,
      bytes: Buffer.from(payload),
    });
  }
  if (eventJson === undefined || eventJson.trim() === "") {
    throw new GestaoFailure(
      "GESTAO_VALIDATION",
      400,
      randomUUID(),
      "multipart field 'event' is required",
    );
  }
  return { eventJson, files };
};

const indexOfBuffer = (haystack: Buffer, needle: Buffer, start: number): number => {
  if (needle.length === 0 || start > haystack.length - needle.length) {
    return -1;
  }
  return haystack.indexOf(needle, start);
};
