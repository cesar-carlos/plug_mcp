import { randomUUID } from "node:crypto";
import type { GestaoComprovante, GestaoPedido } from "../../src/domain/persona-v2/gestao/acesso.js";
import type {
  GestaoConsentimento,
  GestaoVinculoGrant,
} from "../../src/domain/persona-v2/gestao/concessao.js";
import type {
  GestaoOwnerHumanDecision,
  GestaoOwnerInboxItem,
  GestaoOwnerInboxPage,
  GestaoOwnerInboxPort,
  GestaoOwnerPrincipal,
} from "../../src/domain/ports/gestao-owner-tools.port.js";
import { GESTAO_HUB_PROOF_PREFIX } from "../../src/domain/ports/gestao-owner-tools.port.js";
import { GestaoOwnerFailure } from "../../src/application/persona-v2/gestao-owner-tools.js";

export interface MemoryOwnerRequest {
  pedido: GestaoPedido;
  publicRef: string;
  accountName: string;
  agentName: string;
  ownerUserId: string;
  mutations: number;
}

export class MemoryGestaoOwnerInbox implements GestaoOwnerInboxPort {
  readonly rows = new Map<string, MemoryOwnerRequest>();
  decideCalls = 0;

  seed(item: GestaoOwnerInboxItem): MemoryOwnerRequest {
    const stored: MemoryOwnerRequest = { ...item, mutations: 0 };
    this.rows.set(item.pedido.requestId, stored);
    return stored;
  }

  snapshot(requestId: string): {
    revision: number;
    estado: string;
    publicRef: string;
    mutations: number;
  } {
    const row = this.rows.get(requestId);
    if (!row) {
      throw new Error("missing request");
    }
    return {
      revision: row.pedido.revision,
      estado: row.pedido.estado,
      publicRef: row.publicRef,
      mutations: row.mutations,
    };
  }

  reopen(requestId: string): MemoryOwnerRequest {
    const row = this.rows.get(requestId);
    if (!row) {
      throw new Error("missing request");
    }
    const roundId = randomUUID();
    row.pedido = {
      ...row.pedido,
      roundId,
      revision: row.pedido.revision + 1,
      estado: "pending",
      eligibleActions: ["decidir"],
    };
    row.publicRef = roundId;
    row.mutations += 1;
    return row;
  }

  async listReceived(input: {
    readonly ownerUserId: string;
    readonly filters: { status?: string; agentId?: string; cursor?: string; pageSize?: number };
    readonly grantedAgentIds: readonly string[];
  }): Promise<GestaoOwnerInboxPage> {
    let items = [...this.rows.values()]
      .filter((row) => row.ownerUserId === input.ownerUserId)
      .sort((a, b) => a.pedido.requestId.localeCompare(b.pedido.requestId));
    const allowed = new Set(input.grantedAgentIds);
    items = items.filter((row) => allowed.has(row.pedido.agentId));
    if (input.filters.agentId) {
      items = items.filter((row) => row.pedido.agentId === input.filters.agentId);
    }
    if (input.filters.status) {
      items = items.filter((row) => row.pedido.estado === input.filters.status);
    }
    const total = items.length;
    const pageSize = input.filters.pageSize ?? 30;
    const start = input.filters.cursor
      ? items.findIndex((row) => row.pedido.requestId === input.filters.cursor) + 1
      : 0;
    const slice = items.slice(Math.max(0, start), Math.max(0, start) + pageSize);
    const last = slice.at(-1);
    return {
      items: slice,
      total,
      complete: Math.max(0, start) + slice.length >= total,
      nextCursor: last && Math.max(0, start) + slice.length < total ? last.pedido.requestId : null,
    };
  }

  async readReceived(input: {
    readonly ownerUserId: string;
    readonly requestId: string;
  }): Promise<GestaoOwnerInboxItem | null> {
    const row = this.rows.get(input.requestId);
    if (row?.ownerUserId !== input.ownerUserId) {
      return null;
    }
    return row;
  }

  async decideHuman(input: {
    readonly actorUserId: string;
    readonly decision: GestaoOwnerHumanDecision;
  }): Promise<GestaoComprovante> {
    const row = this.rows.get(input.decision.requestId);
    if (row?.ownerUserId !== input.actorUserId) {
      throw new GestaoOwnerFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Pedido indisponível neste perfil.",
      );
    }
    if (row.pedido.revision !== input.decision.expectedRevision) {
      throw new GestaoOwnerFailure(
        "GESTAO_VERSION_CONFLICT",
        409,
        randomUUID(),
        "A revisão não corresponde à rodada vigente.",
      );
    }
    this.decideCalls += 1;
    row.pedido = {
      ...row.pedido,
      revision: row.pedido.revision + 1,
      estado: input.decision.action === "approve" ? "approved" : "rejected",
      eligibleActions: ["nenhuma"],
    };
    row.mutations += 1;
    return {
      attemptId: input.decision.attemptId,
      requestId: row.pedido.requestId,
      revision: row.pedido.revision,
      estado: row.pedido.estado,
      nextAction: "nenhuma",
      supportId: randomUUID(),
    };
  }
}

export class CapturingLogger {
  readonly lines: { level: string; message: string; fields?: Record<string, unknown> }[] = [];

  info(message: string, fields?: Record<string, unknown>): void {
    this.lines.push({ level: "info", message, fields });
  }

  warn(message: string, fields?: Record<string, unknown>): void {
    this.lines.push({ level: "warn", message, fields });
  }

  error(message: string, fields?: Record<string, unknown>): void {
    this.lines.push({ level: "error", message, fields });
  }

  child(): CapturingLogger {
    return this;
  }
}

export const ownerGrant = (input?: Partial<GestaoVinculoGrant>): GestaoVinculoGrant => ({
  grantId: input?.grantId ?? "dddddddd-dddd-4ddd-8ddd-ddddddddddd3",
  accountRef: input?.accountRef ?? "acct_gestao_user_opaque01",
  clientId: input?.clientId ?? null,
  revision: input?.revision ?? 1,
  agentIds: input?.agentIds ?? ["44444444-4444-4444-8444-444444444444"],
  actions: input?.actions ?? ["consultar", "preparar_decisao"],
  newIds: input?.newIds ?? false,
  expiresAt: input?.expiresAt ?? "2027-01-22T22:00:00.000-04:00",
});

export const ownerConsent = (
  selectedGrantIds: readonly string[],
  grants: readonly GestaoVinculoGrant[] = [ownerGrant()],
): GestaoConsentimento => ({
  connectionId: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc3",
  perfil: "gestao",
  personaId: null,
  selectedGrantIds,
  grants,
});

export const ownerPrincipal = (
  input: Partial<GestaoOwnerPrincipal> & Pick<GestaoOwnerPrincipal, "userId" | "consent">,
): GestaoOwnerPrincipal => ({
  hubOrigin: "https://hub.fixture.test",
  credentialKind: "manual_bearer",
  proof: null,
  connectionId: input.consent.connectionId,
  ...input,
});

export const hubProofPrincipal = (
  userId: string,
  consent: GestaoConsentimento,
  proof = `${GESTAO_HUB_PROOF_PREFIX}fixtureproofvalue`,
): GestaoOwnerPrincipal =>
  ownerPrincipal({
    userId,
    consent,
    credentialKind: "hub_proof",
    proof,
  });

export const pendingPedido = (input: {
  ownerUserId: string;
  requestId?: string;
  agentId?: string;
  revision?: number;
}): GestaoOwnerInboxItem => {
  const requestId = input.requestId ?? randomUUID();
  const agentId = input.agentId ?? "44444444-4444-4444-8444-444444444444";
  const pedido: GestaoPedido = {
    requestId,
    roundId: requestId,
    revision: input.revision ?? 1,
    clientId: "22222222-2222-4222-8222-222222222222",
    agentId,
    estado: "pending",
    eligibleActions: ["decidir"],
    retryAfter: null,
  };
  return {
    pedido,
    publicRef: requestId,
    accountName: "Filial Sul",
    agentName: "Vendas",
    ownerUserId: input.ownerUserId,
  };
};
