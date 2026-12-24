import { randomUUID } from "node:crypto";
import type {
  GestaoAgenteConectado,
  GestaoAgenteProprio,
  GestaoCatalogoDetalhe,
  GestaoCatalogoFiltro,
  GestaoCatalogoItem,
  GestaoCatalogoPagina,
  GestaoCatalogoScope,
  GestaoCatalogoSessao,
} from "../../domain/persona-v2/gestao/catalogo.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type { GestaoCatalogoHubPort } from "../../domain/ports/gestao-catalogo.port.js";

interface CatalogCursorV1 {
  readonly v: 1;
  readonly userId: string;
  readonly scope: GestaoCatalogoScope;
  readonly search: string | null;
  readonly status: GestaoCatalogoFiltro["status"];
  readonly page: number;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const encodeCursor = (cursor: CatalogCursorV1): string =>
  Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");

const decodeCursor = (value: string): CatalogCursorV1 | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (record.v !== 1) {
      return null;
    }
    if (typeof record.userId !== "string" || record.userId.length < 1) {
      return null;
    }
    if (record.scope !== "personal" && record.scope !== "global") {
      return null;
    }
    if (record.search !== null && typeof record.search !== "string") {
      return null;
    }
    if (record.status !== null && record.status !== "active" && record.status !== "inactive") {
      return null;
    }
    if (typeof record.page !== "number" || !Number.isInteger(record.page) || record.page < 1) {
      return null;
    }
    return {
      v: 1,
      userId: record.userId,
      scope: record.scope,
      search: record.search,
      status: record.status,
      page: record.page,
    };
  } catch {
    return null;
  }
};

export class GestaoCatalogo {
  constructor(private readonly hub: GestaoCatalogoHubPort) {}

  async session(accessToken: string): Promise<GestaoCatalogoSessao> {
    const session = await this.hub.resolveSession(accessToken);
    if (!session) {
      throw this.auth("Sessão ausente.");
    }
    return session;
  }

  resolveScope(
    session: GestaoCatalogoSessao,
    requested: GestaoCatalogoScope | undefined,
  ): GestaoCatalogoScope {
    if (requested === "global" && !session.admin) {
      throw this.forbidden("Escopo global exige Admin atual.");
    }
    if (requested === "personal") {
      return "personal";
    }
    if (requested === "global") {
      return "global";
    }
    return session.admin ? "global" : "personal";
  }

  async listOwned(
    session: GestaoCatalogoSessao,
    page: number,
    pageSize: number,
  ): Promise<GestaoCatalogoPagina<GestaoAgenteProprio>> {
    const safePage = Math.max(1, page);
    const safeSize = Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize));
    const result = await this.hub.listOwnedAgents(session.userId, safePage, safeSize);
    return {
      items: result.items,
      count: result.items.length,
      total: result.total,
      page: safePage,
      pageSize: safeSize,
      scope: "personal",
      cursor: null,
      nextCursor: null,
    };
  }

  async listConnected(
    session: GestaoCatalogoSessao,
    requested: GestaoCatalogoScope | undefined,
    page: number,
    pageSize: number,
  ): Promise<GestaoCatalogoPagina<GestaoAgenteConectado>> {
    const scope = this.resolveScope(session, requested);
    const safePage = Math.max(1, page);
    const safeSize = Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize));
    const result = await this.hub.listConnected(session.userId, scope, safePage, safeSize);
    return {
      items: result.items,
      count: result.items.length,
      total: result.total,
      page: safePage,
      pageSize: safeSize,
      scope,
      cursor: null,
      nextCursor: null,
    };
  }

  async listCatalog(
    session: GestaoCatalogoSessao,
    input: {
      readonly scope?: GestaoCatalogoScope;
      readonly search?: string;
      readonly status?: GestaoCatalogoFiltro["status"];
      readonly page?: number;
      readonly pageSize?: number;
      readonly cursor?: string;
    },
  ): Promise<GestaoCatalogoPagina<GestaoCatalogoItem>> {
    const requestedScope = input.scope;
    const scope = this.resolveScope(session, requestedScope);
    const search = input.search?.trim() ? input.search.trim() : null;
    const status = input.status ?? null;
    let page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, input.pageSize ?? DEFAULT_PAGE_SIZE));

    if (input.cursor) {
      const decoded = decodeCursor(input.cursor);
      if (decoded?.userId !== session.userId) {
        throw this.forbidden("Cursor de outro titular.");
      }
      if (decoded.scope !== scope || decoded.search !== search || decoded.status !== status) {
        throw this.forbidden("Cursor de outro titular.");
      }
      page = decoded.page;
    }

    const result = await this.hub.listCatalog(session.userId, scope, {
      search,
      status,
      page,
      pageSize,
    });
    const hasNext = page * pageSize < result.total;
    const current: CatalogCursorV1 = {
      v: 1,
      userId: session.userId,
      scope,
      search,
      status,
      page,
    };
    const next: CatalogCursorV1 | null = hasNext ? { ...current, page: page + 1 } : null;
    return {
      items: result.items,
      count: result.items.length,
      total: result.total,
      page,
      pageSize,
      scope,
      cursor: encodeCursor(current),
      nextCursor: next ? encodeCursor(next) : null,
    };
  }

  async getCatalog(
    session: GestaoCatalogoSessao,
    agentId: string,
    requested: GestaoCatalogoScope | undefined,
  ): Promise<GestaoCatalogoDetalhe> {
    const scope = this.resolveScope(session, requested);
    const result = await this.hub.getCatalogAgent(session.userId, scope, agentId);
    if (result === "forbidden" || result === "missing") {
      throw this.forbidden("Acesso recusado.");
    }
    return result;
  }

  private auth(message: string): GestaoFailure {
    return new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), message);
  }

  private forbidden(message: string): GestaoFailure {
    return new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), message);
  }
}
