import type { GestaoManagementGrant } from "../../../domain/persona-v2/gestao/grant-entity.js";
import { normalizeGrantActions } from "./grant-actions.js";
import { filterItemsByGrantAgents, paginateAfterFilter } from "./grant-authorization.js";
import {
  h03Err,
  h03Ok,
  type H03ErroV1,
  type H03PedidoMinimoV1,
  type H03ProjectionPageV1,
  type H03Result,
} from "./h03-contract.js";

export interface ManagementAgentRow {
  readonly agentId: string;
  readonly name: string;
  readonly ownerUserId?: string;
}

export interface ManagementAccessRequestRow {
  readonly requestId: string;
  readonly clientId: string;
  readonly agentId: string;
  readonly estado: H03PedidoMinimoV1["estado"];
  readonly roundId: string;
  readonly revision: number;
}

const projectionError = (supportId: string): H03ErroV1 => ({
  code: "GESTAO_FORBIDDEN",
  httpStatus: 403,
  supportId,
  retry: false,
});

/** Filter by the grant before pagination and totals. Never reuse an admin catalog for a personal token. */
export class ManagementGrantProjectionService {
  projectAgents(input: {
    readonly grant: GestaoManagementGrant;
    readonly items: readonly ManagementAgentRow[];
    readonly offset: number;
    readonly limit: number;
  }): H03ProjectionPageV1<ManagementAgentRow> {
    const filtered = filterItemsByGrantAgents({
      items: input.items,
      agentIdOf: (item) => item.agentId,
      grant: { actions: input.grant.actions, agentIds: input.grant.agentIds },
    });
    const page = paginateAfterFilter({
      items: filtered,
      offset: input.offset,
      limit: input.limit,
    });
    return {
      items: page.items,
      total: page.total,
      offset: Math.max(0, input.offset),
      limit: Math.max(1, Math.min(100, input.limit)),
    };
  }

  projectAccessRequests(input: {
    readonly grant: GestaoManagementGrant;
    readonly items: readonly ManagementAccessRequestRow[];
    readonly offset: number;
    readonly limit: number;
  }): H03Result<H03ProjectionPageV1<ManagementAccessRequestRow | H03PedidoMinimoV1>> {
    const actions = new Set(normalizeGrantActions(input.grant.actions));
    const scoped = input.items.filter((item) => {
      if (input.grant.clientId !== undefined && item.clientId !== input.grant.clientId) {
        return false;
      }
      const allowedAgents = input.grant.agentIds ?? [];
      return allowedAgents.includes(item.agentId);
    });
    const page = paginateAfterFilter({
      items: scoped,
      offset: input.offset,
      limit: input.limit,
    });
    if (!actions.has("consultar")) {
      return h03Ok({
        items: page.items.map((item): H03PedidoMinimoV1 => ({
          requestId: item.requestId,
          agentId: item.agentId,
          estado: item.estado,
        })),
        total: page.total,
        offset: Math.max(0, input.offset),
        limit: Math.max(1, Math.min(100, input.limit)),
      });
    }
    return h03Ok({
      items: page.items,
      total: page.total,
      offset: Math.max(0, input.offset),
      limit: Math.max(1, Math.min(100, input.limit)),
    });
  }

  refuseAdminCatalogForPersonalToken(input: {
    readonly grant: GestaoManagementGrant;
    readonly catalogKind: "admin" | "personal";
    readonly supportId: string;
  }): H03Result<true> {
    if (input.catalogKind === "admin" && input.grant.profile !== "admin") {
      return h03Err(projectionError(input.supportId));
    }
    if (input.catalogKind === "admin" && input.grant.profile === "admin") {
      const actions = normalizeGrantActions(input.grant.actions);
      if (!actions.includes("consultar") || (input.grant.agentIds ?? []).length === 0) {
        return h03Err(projectionError(input.supportId));
      }
    }
    return h03Ok(true);
  }

  refuseDecisionByDelegatedProof(supportId: string): H03Result<never> {
    return h03Err(projectionError(supportId));
  }
}
