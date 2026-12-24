import { randomUUID } from "node:crypto";
import {
  h03Err,
  h03Ok,
  type H03AccessPedido,
  type H03AccessRequestResult,
  type H03ErroV1,
  type H03PedidoMinimoV1,
  type H03Result,
} from "./h03-contract.js";
import type { ManagementGrantProofPresentation, ManagementGrantService } from "./grant-service.js";

/**
 * H02 cycle shapes consumed by H03. `requestAccess` wires to
 * `ClientAgentAccessRequestService.requestAccess` — the cycle itself has no
 * `requestAccess`. `readPair` wires to `ClientAgentAccessCycleService.readPair`.
 * Never call cycle `decide` with a Bearer proof.
 */
export interface AccessCyclePort {
  readPair(input: {
    readonly clientId: string;
    readonly agentId: string;
    readonly viewer: "client" | "owner";
  }): Promise<H03AccessPedido | null>;
  requestAccess(
    clientId: string,
    agentIds: readonly string[],
  ): Promise<H03Result<H03AccessRequestResult> | H03AccessRequestResult>;
}

const deny = (supportId: string): H03Result<never> =>
  h03Err({
    code: "GESTAO_FORBIDDEN",
    httpStatus: 403,
    supportId,
    retry: false,
  });

const asRequestResult = (
  result: H03Result<H03AccessRequestResult> | H03AccessRequestResult,
): H03Result<H03AccessRequestResult> => {
  if (typeof result === "object" && result !== null && "ok" in result) {
    return result;
  }
  return h03Ok(result);
};

export class ManagementGrantAccessService {
  constructor(
    private readonly grants: ManagementGrantService,
    private readonly cycle: AccessCyclePort,
  ) {}

  async requestAccess(input: {
    readonly presentation: ManagementGrantProofPresentation;
    readonly clientId: string;
    readonly agentIds: readonly string[];
    readonly action:
      "primeiro_pedido_selecionados" | "primeiro_pedido_novo_id" | "reenviar" | "reabrir";
  }): Promise<H03Result<H03AccessRequestResult>> {
    const authorized = await this.grants.authorize(input.presentation, {
      action: input.action,
      clientId: input.clientId,
      agentId: input.agentIds[0] ?? null,
      agentIds: input.agentIds,
    });
    if (!authorized.ok) {
      return authorized;
    }
    const result = asRequestResult(await this.cycle.requestAccess(input.clientId, input.agentIds));
    if (!result.ok) {
      const supportId = randomUUID();
      const status = result.error.httpStatus;
      return h03Err({
        code: status === 409 ? "GESTAO_VERSION_CONFLICT" : "GESTAO_FORBIDDEN",
        httpStatus: status === 409 ? 409 : 403,
        supportId,
        retry: false,
      });
    }
    return h03Ok(result.value);
  }

  async readPair(input: {
    readonly presentation: ManagementGrantProofPresentation;
    readonly clientId: string;
    readonly agentId: string;
    readonly viewer: "client" | "owner";
  }): Promise<H03Result<H03AccessPedido | H03PedidoMinimoV1 | null>> {
    const authorized = await this.grants.authorize(input.presentation, {
      action: "consultar",
      clientId: input.clientId,
      agentId: input.agentId,
    });
    if (!authorized.ok) {
      return this.readMinimumIfOwnAttempt(input, authorized.error);
    }
    return h03Ok(
      await this.cycle.readPair({
        clientId: input.clientId,
        agentId: input.agentId,
        viewer: input.viewer,
      }),
    );
  }

  async prepareDecision(input: {
    readonly presentation: ManagementGrantProofPresentation;
    readonly clientId: string;
    readonly agentId: string;
  }): Promise<H03Result<{ readonly requestId: string | null }>> {
    const authorized = await this.grants.authorize(input.presentation, {
      action: "preparar_decisao",
      clientId: input.clientId,
      agentId: input.agentId,
    });
    if (!authorized.ok) {
      return authorized;
    }
    const pedido = await this.cycle.readPair({
      clientId: input.clientId,
      agentId: input.agentId,
      viewer: "owner",
    });
    return h03Ok({ requestId: pedido?.requestId ?? null });
  }

  decideByDelegatedProof(supportId: string): H03Result<never> {
    return deny(supportId);
  }

  private async readMinimumIfOwnAttempt(
    input: {
      readonly presentation: ManagementGrantProofPresentation;
      readonly clientId: string;
      readonly agentId: string;
      readonly viewer: "client" | "owner";
    },
    consultarError: H03ErroV1,
  ): Promise<H03Result<H03AccessPedido | H03PedidoMinimoV1 | null>> {
    const granted = await this.grants.authorize(input.presentation, {
      action: "primeiro_pedido_selecionados",
      clientId: input.clientId,
      agentId: input.agentId,
      agentIds: [input.agentId],
    });
    const newId = granted.ok
      ? granted
      : await this.grants.authorize(input.presentation, {
          action: "primeiro_pedido_novo_id",
          clientId: input.clientId,
          agentId: input.agentId,
          agentIds: [input.agentId],
        });
    if (!newId.ok) {
      return h03Err(consultarError);
    }
    const pedido = await this.cycle.readPair({
      clientId: input.clientId,
      agentId: input.agentId,
      viewer: input.viewer,
    });
    if (!pedido) {
      return h03Ok(null);
    }
    return h03Ok({
      requestId: pedido.requestId,
      agentId: pedido.agentId,
      estado: asMinimoEstado(pedido.estado),
    });
  }
}

const asMinimoEstado = (estado: string): H03PedidoMinimoV1["estado"] => {
  if (
    estado === "pending" ||
    estado === "approved" ||
    estado === "rejected" ||
    estado === "expired" ||
    estado === "revoked"
  ) {
    return estado;
  }
  return "unknown";
};
