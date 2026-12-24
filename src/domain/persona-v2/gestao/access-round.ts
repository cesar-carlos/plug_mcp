import type { GestaoComprovante, GestaoPedido } from "./acesso.js";

export type AccessRequestRefResolution =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" | "conflict" };

/**
 * Legacy routes that only receive `requestId` must prove the round.
 * Missing revision is never filled with the newest row.
 * The public reference can differ from both the request and the round.
 * This proof is MCP-side (typed `decide` / memória): `expectedRevision` must
 * equal the stored revision. It does not close V05 on pin hub REST that still
 * ignores attemptId + publicRef/expectedRevision.
 */
export const proveAccessRequestRound = (input: {
  readonly requestId: string;
  readonly pedido:
    | (Pick<GestaoPedido, "requestId" | "roundId" | "revision"> & {
        readonly publicRef: string;
      })
    | null;
  readonly publicRef?: string;
  readonly expectedRevision?: number;
}): AccessRequestRefResolution => {
  if (!input.pedido) {
    return { ok: false, reason: "not_found" };
  }
  if (
    input.requestId !== input.pedido.requestId ||
    (input.expectedRevision !== undefined && input.expectedRevision !== input.pedido.revision)
  ) {
    return { ok: false, reason: "conflict" };
  }
  if (input.publicRef !== undefined) {
    return input.publicRef === input.pedido.publicRef
      ? { ok: true }
      : { ok: false, reason: "conflict" };
  }
  if (input.expectedRevision !== undefined) {
    return input.expectedRevision === input.pedido.revision
      ? { ok: true }
      : { ok: false, reason: "conflict" };
  }
  if (input.pedido.publicRef === input.requestId) {
    return { ok: true };
  }
  return { ok: false, reason: "conflict" };
};

/** First POST of this attempt changed the round. Replay may then be lost_response. */
export const accessAttemptHadEffect = (estado: GestaoComprovante["estado"]): boolean =>
  estado === "approved" || estado === "rejected";

export const eligibleActionsForPedido = (input: {
  readonly estado: GestaoPedido["estado"];
  readonly viewer: "client" | "owner";
  readonly debounced: boolean;
}): readonly GestaoPedido["eligibleActions"][number][] => {
  if (input.estado === "absent") {
    return input.viewer === "client" ? ["solicitar"] : ["nenhuma"];
  }
  if (input.estado === "pending") {
    if (input.viewer === "owner") {
      return ["decidir", "conferir"];
    }
    return input.debounced ? ["acompanhar"] : ["acompanhar", "reenviar"];
  }
  if (input.estado === "approved") {
    return ["conferir"];
  }
  if (input.estado === "rejected" || input.estado === "expired") {
    return input.viewer === "client" ? ["reabrir", "conferir"] : ["conferir"];
  }
  if (input.estado === "revoked") {
    return ["nenhuma"];
  }
  return ["conferir"];
};

export const selectedRoundStillPending = (
  selected: { readonly requestId: string; readonly roundId: string },
  current: { readonly requestId: string; readonly roundId: string; readonly estado: string },
): boolean =>
  current.requestId === selected.requestId &&
  current.roundId === selected.roundId &&
  current.estado === "pending";
