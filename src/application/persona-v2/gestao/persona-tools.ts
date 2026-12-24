import { randomUUID } from "node:crypto";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import type { GestaoManagementGrant } from "../../../domain/persona-v2/gestao/grant-entity.js";
import type { ManagementGrantAccessService } from "./grant-access-service.js";
import { presentManagementGrant } from "./grant-presentation.js";
import type { ManagementGrantProjectionService } from "./grant-projection-service.js";
import type { ManagementAgentRow, ManagementAccessRequestRow } from "./grant-projection-service.js";
import type { ManagementGrantProofPresentation, ManagementGrantService } from "./grant-service.js";
import {
  h03Err,
  type H03ConsentimentoV1,
  type H03ErroV1,
  type H03Result,
  type H03VinculoGrantV1,
} from "./h03-contract.js";
import { GESTAO_PERSONA_TOOL_NAMES, type GestaoPersonaToolName } from "./persona-tool-schemas.js";

export interface GestaoPersonaGrantBinding {
  readonly proof: string;
  readonly grant: H03VinculoGrantV1;
}

export interface GestaoPersonaSession {
  readonly personaId: string | null;
  readonly origin: string;
  readonly authorityVersion: number;
  readonly credentialsUpdatedAt: Date;
  readonly bindings: readonly GestaoPersonaGrantBinding[];
  readonly consent: H03ConsentimentoV1 | null;
}

export interface GestaoPersonaCatalogPort {
  listAgents(clientId: string): Promise<readonly ManagementAgentRow[]>;
  listAccessRequests(clientId: string): Promise<readonly ManagementAccessRequestRow[]>;
}

export interface GestaoGrantedSource {
  readonly id: string;
  readonly name: string;
}

export const filterGrantedSources = (
  sources: readonly GestaoGrantedSource[],
  grantedSourceIds: readonly string[],
): readonly GestaoGrantedSource[] => {
  const allowed = new Set(grantedSourceIds);
  return sources.filter((source) => allowed.has(source.id));
};

export interface GestaoPersonaToolContext {
  readonly session: GestaoPersonaSession;
  readonly discovered: ReadonlySet<string>;
}

const fail = (code: H03ErroV1["code"], httpStatus: H03ErroV1["httpStatus"]): H03ErroV1 => ({
  code,
  httpStatus,
  supportId: randomUUID(),
  retry: false,
});

const selectedBindings = (session: GestaoPersonaSession): readonly GestaoPersonaGrantBinding[] => {
  if (session.consent === null) {
    return session.bindings;
  }
  if (session.consent.selectedGrantIds.length === 0) {
    return [];
  }
  const selected = new Set(session.consent.selectedGrantIds);
  return session.bindings.filter((binding) => selected.has(binding.grant.grantId));
};

export class GestaoPersonaTools {
  constructor(
    private readonly grants: ManagementGrantService,
    private readonly access: ManagementGrantAccessService,
    private readonly projection: ManagementGrantProjectionService,
    private readonly catalog: GestaoPersonaCatalogPort,
  ) {}

  discoveredTools(session: GestaoPersonaSession): readonly GestaoPersonaToolName[] {
    if (selectedBindings(session).length === 0) {
      return [];
    }
    return GESTAO_PERSONA_TOOL_NAMES;
  }

  async invoke(
    name: string,
    ctx: GestaoPersonaToolContext,
    args: Record<string, unknown>,
  ): Promise<H03Result<unknown>> {
    const visible = this.discoveredTools(ctx.session);
    if (!visible.includes(name as GestaoPersonaToolName) || !ctx.discovered.has(name)) {
      return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
    switch (name) {
      case "listar_contas_autorizadas":
        return this.listAccounts(ctx.session);
      case "listar_agentes_da_conta":
        return this.listAgents(ctx.session, args);
      case "consultar_pedidos_de_acesso":
        return this.listRequests(ctx.session, args);
      case "solicitar_acesso_agente":
        return this.requestAccess(ctx.session, args, "primeiro_pedido_selecionados");
      case "reenviar_pedido_de_acesso":
        return this.requestAccess(ctx.session, args, "reenviar");
      default:
        return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
  }

  listAccounts(session: GestaoPersonaSession): H03Result<readonly H03VinculoGrantV1[]> {
    const bindings = selectedBindings(session);
    return {
      ok: true,
      value: bindings.map((binding) => binding.grant),
    };
  }

  async listAgents(
    session: GestaoPersonaSession,
    args: Record<string, unknown>,
  ): Promise<H03Result<unknown>> {
    const resolved = this.resolveBinding(session, args);
    if (!resolved.ok) {
      return resolved;
    }
    const authorized = await this.grants.authorize(resolved.value.presentation, {
      action: "consultar",
      clientId: resolved.value.grant.clientId,
      agentId: null,
    });
    if (!authorized.ok) {
      return authorized;
    }
    const clientId = resolved.value.grant.clientId;
    if (clientId === null) {
      return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
    const items = await this.catalog.listAgents(clientId);
    return {
      ok: true,
      value: this.projection.projectAgents({
        grant: authorized.value,
        items,
        offset: numberArg(args.offset, 0),
        limit: numberArg(args.limit, 30),
      }),
    };
  }

  async listRequests(
    session: GestaoPersonaSession,
    args: Record<string, unknown>,
  ): Promise<H03Result<unknown>> {
    const resolved = this.resolveBinding(session, args);
    if (!resolved.ok) {
      return resolved;
    }
    const authorized = await this.authorizeForRead(
      resolved.value.presentation,
      resolved.value.grant,
    );
    if (!authorized.ok) {
      return authorized;
    }
    const clientId = resolved.value.grant.clientId;
    if (clientId === null) {
      return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
    const items = await this.catalog.listAccessRequests(clientId);
    const agentId = typeof args.agentId === "string" ? args.agentId : undefined;
    const scoped = agentId ? items.filter((item) => item.agentId === agentId) : items;
    return this.projection.projectAccessRequests({
      grant: authorized.value,
      items: scoped,
      offset: numberArg(args.offset, 0),
      limit: numberArg(args.limit, 30),
    });
  }

  async requestAccess(
    session: GestaoPersonaSession,
    args: Record<string, unknown>,
    action: "primeiro_pedido_selecionados" | "primeiro_pedido_novo_id" | "reenviar" | "reabrir",
  ): Promise<H03Result<unknown>> {
    if (Array.isArray(args.agentIds) && args.agentIds.length > 1) {
      return h03Err(fail("GESTAO_VALIDATION", 400));
    }
    const agentId = typeof args.agentId === "string" ? args.agentId : undefined;
    if (!agentId) {
      return h03Err(fail("GESTAO_VALIDATION", 400));
    }
    const resolved = this.resolveBinding(session, args);
    if (!resolved.ok) {
      return resolved;
    }
    const clientId = resolved.value.grant.clientId;
    if (clientId === null) {
      return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
    const chosen = this.chooseRequestAction(resolved.value.grant, action, agentId);
    return this.access.requestAccess({
      presentation: resolved.value.presentation,
      clientId,
      agentIds: [agentId],
      action: chosen,
    });
  }

  decideByDelegatedProof(supportId: string): H03Result<never> {
    return this.access.decideByDelegatedProof(supportId);
  }

  private chooseRequestAction(
    grant: H03VinculoGrantV1,
    requested: "primeiro_pedido_selecionados" | "primeiro_pedido_novo_id" | "reenviar" | "reabrir",
    agentId: string,
  ): "primeiro_pedido_selecionados" | "primeiro_pedido_novo_id" | "reenviar" | "reabrir" {
    if (requested === "reenviar" || requested === "reabrir") {
      return requested;
    }
    if (grant.agentIds.includes(agentId)) {
      return "primeiro_pedido_selecionados";
    }
    if (grant.newIds) {
      return "primeiro_pedido_novo_id";
    }
    return "primeiro_pedido_selecionados";
  }

  private async authorizeForRead(
    presentation: ManagementGrantProofPresentation,
    grant: H03VinculoGrantV1,
  ): Promise<H03Result<GestaoManagementGrant>> {
    const consultar = await this.grants.authorize(presentation, {
      action: "consultar",
      clientId: grant.clientId,
      agentId: grant.agentIds[0] ?? null,
    });
    if (consultar.ok) {
      return consultar;
    }
    return this.grants.authorize(presentation, {
      action: "primeiro_pedido_selecionados",
      clientId: grant.clientId,
      agentId: grant.agentIds[0] ?? null,
      agentIds: grant.agentIds[0] ? [grant.agentIds[0]] : [],
    });
  }

  private resolveBinding(
    session: GestaoPersonaSession,
    args: Record<string, unknown>,
  ): H03Result<{
    readonly grant: H03VinculoGrantV1;
    readonly presentation: ManagementGrantProofPresentation;
  }> {
    const bindings = selectedBindings(session);
    if (bindings.length === 0) {
      return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
    const accountRef = typeof args.accountRef === "string" ? args.accountRef : undefined;
    const clientId = typeof args.clientId === "string" ? args.clientId : undefined;
    const matches = bindings.filter((binding) => {
      if (accountRef && binding.grant.accountRef !== accountRef) {
        return false;
      }
      if (clientId && binding.grant.clientId !== clientId) {
        return false;
      }
      return true;
    });
    if (matches.length === 0) {
      return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
    if (matches.length > 1 && !accountRef && !clientId) {
      throw new PersonaV2Error(
        "INVALID_PLAN",
        "Há mais de uma conta autorizada. Informe accountRef antes de continuar.",
      );
    }
    const chosen = matches[0];
    if (!chosen) {
      return h03Err(fail("GESTAO_FORBIDDEN", 403));
    }
    return {
      ok: true,
      value: {
        grant: chosen.grant,
        presentation: presentManagementGrant({
          proof: chosen.proof,
          origin: session.origin,
          authorityVersion: session.authorityVersion,
          credentialsUpdatedAt: session.credentialsUpdatedAt,
          personaId: session.personaId,
          consent: session.consent,
        }),
      },
    };
  }
}

const numberArg = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
