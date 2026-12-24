import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import type { H03AccessPedido } from "./h03-contract.js";
import type { IniciarCadastroFonteInput } from "./persona-tool-schemas.js";
import { hasApprovedAccessBinding } from "./persona-tool-schemas.js";

export interface GestaoSourceSetupBinding {
  readonly requestId: string;
  readonly accountRef: string;
  readonly agentId: string;
  readonly clientId: string;
  readonly revision: number;
  readonly localGrantId?: string;
  readonly roundId?: string;
}

export interface GestaoApprovedAccessLookup {
  readApproved(input: {
    readonly requestId?: string;
    readonly accountRef?: string;
    readonly agentId?: string;
  }): Promise<
    (H03AccessPedido & { readonly accountRef: string; readonly localGrantId?: string }) | null
  >;
}

export const validateApprovedAccessBinding = async (
  input: IniciarCadastroFonteInput,
  lookup: GestaoApprovedAccessLookup,
): Promise<GestaoSourceSetupBinding> => {
  if (!hasApprovedAccessBinding(input)) {
    throw new PersonaV2Error("INVALID_PLAN", "Referência de pedido incompleta.");
  }
  if (!input.requestId || !input.accountRef || !input.agentId) {
    throw new PersonaV2Error(
      "INVALID_PLAN",
      "Pedido aprovado exige requestId, accountRef e agentId juntos.",
    );
  }
  const pair = await lookup.readApproved({
    requestId: input.requestId,
    accountRef: input.accountRef,
    agentId: input.agentId,
  });
  if (pair?.estado !== "approved") {
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Pedido aprovado indisponível.");
  }
  if (
    pair.requestId !== input.requestId ||
    pair.agentId !== input.agentId ||
    pair.accountRef !== input.accountRef ||
    !pair.clientId
  ) {
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Referência de pedido divergente.");
  }
  return {
    requestId: pair.requestId,
    accountRef: pair.accountRef,
    agentId: pair.agentId,
    clientId: pair.clientId,
    revision: pair.revision,
    ...(pair.localGrantId ? { localGrantId: pair.localGrantId, roundId: pair.roundId } : {}),
  };
};

export const revalidateApprovedAccess = async (
  bound: GestaoSourceSetupBinding,
  lookup: GestaoApprovedAccessLookup | undefined,
): Promise<void> => {
  if (!lookup)
    throw new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Consulta de pedido indisponível.");
  const current = await validateApprovedAccessBinding(bound, lookup);
  if (
    current.clientId !== bound.clientId ||
    current.revision !== bound.revision ||
    current.localGrantId !== bound.localGrantId ||
    current.roundId !== bound.roundId
  ) {
    throw new PersonaV2Error("STALE_AUTHORIZATION", "A conta ou revisão do pedido mudou.");
  }
};
