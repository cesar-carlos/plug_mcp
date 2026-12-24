import type { GestaoAccessCyclePort } from "../../domain/ports/gestao-access-cycle.port.js";
import type {
  GestaoOwnerHumanDecision,
  GestaoOwnerInboxFilters,
  GestaoOwnerInboxItem,
  GestaoOwnerInboxPage,
  GestaoOwnerInboxPort,
} from "../../domain/ports/gestao-owner-tools.port.js";

const ISOLATED_FETCH_PAGE = 1000;

/**
 * T02 inbox over the H02/M03 cycle. Filters `grantedAgentIds` before paging.
 * Empty granted set is zero agents, never any. `decideHuman` is the cycle
 * decide; callers must go through `confirmHumanDecision` (15 min prep).
 */
export class GestaoOwnerInboxFromCycle implements GestaoOwnerInboxPort {
  constructor(private readonly cycle: GestaoAccessCyclePort) {}

  async listReceived(input: {
    readonly ownerUserId: string;
    readonly filters: GestaoOwnerInboxFilters;
    readonly grantedAgentIds: readonly string[];
  }): Promise<GestaoOwnerInboxPage> {
    const allowed = new Set(input.grantedAgentIds);
    if (allowed.size === 0) {
      return { items: [], complete: true, nextCursor: null, total: 0 };
    }
    const page = await this.cycle.listOwnerRequests({
      ownerUserId: input.ownerUserId,
      filters: {
        ...(input.filters.status ? { status: input.filters.status } : {}),
        ...(input.filters.agentId ? { agentId: input.filters.agentId } : {}),
        pageSize: ISOLATED_FETCH_PAGE,
      },
    });
    const filtered = page.items
      .filter((item) => allowed.has(item.pedido.agentId))
      .map((item) => this.toItem(input.ownerUserId, item));
    return this.paginate(filtered, input.filters);
  }

  async readReceived(input: {
    readonly ownerUserId: string;
    readonly requestId: string;
  }): Promise<GestaoOwnerInboxItem | null> {
    const page = await this.cycle.listOwnerRequests({
      ownerUserId: input.ownerUserId,
      filters: { pageSize: ISOLATED_FETCH_PAGE },
    });
    const found = page.items.find((item) => item.pedido.requestId === input.requestId);
    return found ? this.toItem(input.ownerUserId, found) : null;
  }

  async decideHuman(input: {
    readonly actorUserId: string;
    readonly decision: GestaoOwnerHumanDecision;
  }): ReturnType<GestaoAccessCyclePort["decide"]> {
    return this.cycle.decide({
      attemptId: input.decision.attemptId,
      requestId: input.decision.requestId,
      expectedRevision: input.decision.expectedRevision,
      action: input.decision.action,
      actorUserId: input.actorUserId,
      ...(input.decision.publicRef ? { publicRef: input.decision.publicRef } : {}),
    });
  }

  private toItem(
    ownerUserId: string,
    item: {
      readonly pedido: GestaoOwnerInboxItem["pedido"];
      readonly publicRef: string;
      readonly accountName: string;
      readonly agentName: string;
    },
  ): GestaoOwnerInboxItem {
    return {
      pedido: item.pedido,
      publicRef: item.publicRef,
      accountName: item.accountName,
      agentName: item.agentName,
      ownerUserId,
    };
  }

  private paginate(
    items: readonly GestaoOwnerInboxItem[],
    filters: GestaoOwnerInboxFilters,
  ): GestaoOwnerInboxPage {
    const sorted = [...items].sort((a, b) => a.pedido.requestId.localeCompare(b.pedido.requestId));
    const pageSize = filters.pageSize ?? 30;
    const start = filters.cursor
      ? sorted.findIndex((row) => row.pedido.requestId === filters.cursor) + 1
      : 0;
    const from = Math.max(0, start);
    const slice = sorted.slice(from, from + pageSize);
    const last = slice.at(-1);
    const complete = from + slice.length >= sorted.length;
    return {
      items: slice,
      complete,
      nextCursor: last && !complete ? last.pedido.requestId : null,
      total: sorted.length,
    };
  }
}
