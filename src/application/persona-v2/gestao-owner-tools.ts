import { randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { LoggerPort } from "../../domain/ports/logger.port.js";
import type {
  GestaoAcaoConcedida,
  GestaoConsentimento,
  GestaoVinculoGrant,
} from "../../domain/persona-v2/gestao/concessao.js";
import type { GestaoErro } from "../../domain/persona-v2/gestao/erros.js";
import { gestaoConsentimentoSchema } from "./gestao/schemas.js";
import {
  GESTAO_OWNER_TOOL_NAMES,
  gestaoOwnerListAgentsInputSchema,
  gestaoOwnerListInboxInputSchema,
  gestaoOwnerPrepareInputSchema,
  gestaoOwnerToolDescriptors,
  isGestaoOwnerToolName,
  type GestaoOwnerToolName,
} from "./gestao-owner-catalog.js";
import { GESTAO_OWNER_INSTRUCTIONS } from "./gestao-owner-instructions.js";
import {
  GESTAO_HUB_PROOF_PREFIX,
  type GestaoOwnerHumanDecision,
  type GestaoOwnerInboxPort,
  type GestaoOwnerPrincipal,
} from "../../domain/ports/gestao-owner-tools.port.js";

export const GESTAO_OWNER_REVIEW_TTL_MS = 15 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 30;
const JWT_SHAPE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

export class GestaoOwnerFailure extends Error {
  readonly retry = false as const;

  constructor(
    readonly code: GestaoErro["code"],
    readonly httpStatus: GestaoErro["httpStatus"],
    readonly supportId: string,
    message: string,
  ) {
    super(message);
    this.name = "GestaoOwnerFailure";
  }

  toErro(): GestaoErro {
    return {
      code: this.code,
      httpStatus: this.httpStatus,
      supportId: this.supportId,
      retry: false,
    };
  }
}

export interface GestaoOwnerToolResult {
  readonly isError: boolean;
  readonly structured: Record<string, unknown>;
}

const toolAction = (name: GestaoOwnerToolName): GestaoAcaoConcedida => {
  if (name === "preparar_decisao_de_acesso") {
    return "preparar_decisao";
  }
  return "consultar";
};

const looksLikeJwt = (value: string): boolean => JWT_SHAPE.test(value.trim());

const fail = (
  code: GestaoErro["code"],
  httpStatus: GestaoErro["httpStatus"],
  message: string,
): GestaoOwnerFailure => new GestaoOwnerFailure(code, httpStatus, randomUUID(), message);

export const parseGestaoOwnerConsent = (value: unknown): GestaoConsentimento => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw fail("GESTAO_VALIDATION", 400, "Consentimento de gestão ausente.");
  }
  if (!("selectedGrantIds" in value)) {
    throw fail(
      "GESTAO_VALIDATION",
      400,
      "Envie selectedGrantIds no consentimento. Omissão não equivale a vazio.",
    );
  }
  const grants = "grants" in value ? value.grants : undefined;
  if (Array.isArray(grants)) {
    for (const grant of grants) {
      if (grant === null || typeof grant !== "object" || Array.isArray(grant)) {
        continue;
      }
      if (!("agentIds" in grant)) {
        throw fail(
          "GESTAO_VALIDATION",
          400,
          "Envie agentIds em cada concessão. Omissão não equivale a qualquer agente.",
        );
      }
    }
  }
  const parsed = gestaoConsentimentoSchema.safeParse(value);
  if (!parsed.success) {
    throw fail("GESTAO_VALIDATION", 400, "Consentimento de gestão inválido.");
  }
  return parsed.data;
};

export const assertGestaoOwnerCredential = (principal: GestaoOwnerPrincipal): void => {
  if (principal.credentialKind === "hub_proof") {
    const proof = principal.proof ?? "";
    if (looksLikeJwt(proof) || !proof.startsWith(GESTAO_HUB_PROOF_PREFIX)) {
      throw fail("GESTAO_FORBIDDEN", 403, "A prova de gestão não é um JWT de sessão.");
    }
  }
  if (principal.proof !== null && looksLikeJwt(principal.proof)) {
    throw fail("GESTAO_FORBIDDEN", 403, "A prova de gestão não é um JWT de sessão.");
  }
};

const grantLive = (grant: GestaoVinculoGrant, now: Date): boolean =>
  grant.expiresAt === null || Date.parse(grant.expiresAt) > now.getTime();

export const effectiveOwnerGrants = (
  consent: GestaoConsentimento,
  now: Date,
): readonly GestaoVinculoGrant[] => {
  if (consent.selectedGrantIds.length === 0) {
    return [];
  }
  const selected = new Set(consent.selectedGrantIds);
  return consent.grants.filter((grant) => selected.has(grant.grantId) && grantLive(grant, now));
};

export const grantedOwnerActions = (
  grants: readonly GestaoVinculoGrant[],
): ReadonlySet<GestaoAcaoConcedida> => {
  const actions = new Set<GestaoAcaoConcedida>();
  for (const grant of grants) {
    for (const action of grant.actions) {
      actions.add(action);
    }
  }
  return actions;
};

export const grantedOwnerAgentIds = (grants: readonly GestaoVinculoGrant[]): readonly string[] => {
  const ids = new Set<string>();
  for (const grant of grants) {
    for (const id of grant.agentIds) {
      ids.add(id);
    }
  }
  return [...ids];
};

interface GestaoOwnerReview {
  readonly revision: number;
  readonly expiresAtMs: number;
  readonly publicRef: string;
  csrf?: string;
}

export class GestaoOwnerTools {
  private readonly reviews = new Map<string, GestaoOwnerReview>();

  constructor(
    private readonly deps: {
      readonly inbox: GestaoOwnerInboxPort;
      readonly publicBaseUrl: string;
      readonly logger?: LoggerPort;
      readonly now?: () => Date;
    },
  ) {}

  instructions(): string {
    return GESTAO_OWNER_INSTRUCTIONS;
  }

  listTools(principal: GestaoOwnerPrincipal): ReturnType<typeof gestaoOwnerToolDescriptors> {
    this.assertPrincipal(principal);
    const actions = grantedOwnerActions(effectiveOwnerGrants(principal.consent, this.now()));
    return gestaoOwnerToolDescriptors().filter((tool) => actions.has(toolAction(tool.name)));
  }

  async callTool(
    principal: GestaoOwnerPrincipal,
    name: string,
    args: unknown,
  ): Promise<GestaoOwnerToolResult> {
    try {
      this.assertPrincipal(principal);
      if (!isGestaoOwnerToolName(name)) {
        return this.denied("Ferramenta de gestão indisponível neste recurso.");
      }
      const required = toolAction(name);
      const grants = effectiveOwnerGrants(principal.consent, this.now()).filter((grant) =>
        grant.actions.includes(required),
      );
      if (!grants.length) {
        return this.denied("A concessão vigente não inclui esta ferramenta.");
      }
      if (this.triesToDecide(args)) {
        return this.denied("A tool não aprova nem recusa. Confirme no navegador.");
      }
      if (name === "listar_solicitacoes_recebidas") {
        return this.ok(await this.listInbox(principal, grants, args));
      }
      if (name === "listar_meus_agentes") {
        return this.ok(await this.listAgents(principal, grants, args));
      }
      return this.ok(await this.prepare(principal, grants, args));
    } catch (error) {
      if (error instanceof z.ZodError) {
        const invalid = fail("GESTAO_VALIDATION", 400, "Argumentos de gestão inválidos.");
        this.logDenial(invalid);
        return {
          isError: true,
          structured: {
            code: invalid.code,
            message: invalid.message,
            supportId: invalid.supportId,
            retry: false,
          },
        };
      }
      if (error instanceof GestaoOwnerFailure) {
        this.logDenial(error);
        return {
          isError: true,
          structured: {
            code: error.code,
            message: error.message,
            supportId: error.supportId,
            retry: false,
          },
        };
      }
      throw error;
    }
  }

  async previewReview(
    principal: GestaoOwnerPrincipal,
    requestId: string,
  ): Promise<{ requestId: string; revision: number; estado: string }> {
    this.assertPrincipal(principal);
    const grants = effectiveOwnerGrants(principal.consent, this.now()).filter(
      (grant) => grant.actions.includes("consultar") || grant.actions.includes("preparar_decisao"),
    );
    const actions = grantedOwnerActions(grants);
    if (!actions.has("consultar") && !actions.has("preparar_decisao")) {
      throw fail("GESTAO_FORBIDDEN", 403, "A concessão vigente não inclui esta revisão.");
    }
    const item = await this.requireOwned(principal.userId, requestId);
    this.assertAgentGrant(grants, item.pedido.agentId);
    return {
      requestId: item.pedido.requestId,
      revision: item.pedido.revision,
      estado: item.pedido.estado,
    };
  }

  async confirmHumanDecision(
    principal: GestaoOwnerPrincipal,
    decision: GestaoOwnerHumanDecision,
  ): Promise<ReturnType<GestaoOwnerInboxPort["decideHuman"]>> {
    this.assertPrincipal(principal);
    if (principal.credentialKind !== "human_session") {
      throw fail("GESTAO_FORBIDDEN", 403, "Bearer não decide o ciclo de pedidos.");
    }
    const grants = effectiveOwnerGrants(principal.consent, this.now()).filter((grant) =>
      grant.actions.includes("preparar_decisao"),
    );
    if (!grantedOwnerActions(grants).has("preparar_decisao")) {
      throw fail("GESTAO_FORBIDDEN", 403, "A concessão vigente não inclui preparar decisão.");
    }
    const item = await this.requireOwned(principal.userId, decision.requestId);
    this.assertAgentGrant(grants, item.pedido.agentId);
    if (item.pedido.revision !== decision.expectedRevision) {
      throw fail("GESTAO_VERSION_CONFLICT", 409, "A revisão não corresponde à rodada vigente.");
    }
    if (decision.publicRef && decision.publicRef !== item.publicRef) {
      throw fail("GESTAO_VERSION_CONFLICT", 409, "A revisão não corresponde à rodada vigente.");
    }
    this.assertLivePreparation(decision.requestId, item.pedido.revision);
    return this.deps.inbox.decideHuman({
      actorUserId: principal.userId,
      decision,
    });
  }

  private assertPrincipal(principal: GestaoOwnerPrincipal): void {
    assertGestaoOwnerCredential(principal);
    parseGestaoOwnerConsent(principal.consent);
    if (principal.consent.perfil !== "gestao") {
      throw fail("GESTAO_FORBIDDEN", 403, "Esta conexão é de gestão do proprietário.");
    }
    if (principal.consent.personaId !== null) {
      throw fail("GESTAO_FORBIDDEN", 403, "A gestão do proprietário não usa persona.");
    }
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private triesToDecide(args: unknown): boolean {
    if (args === null || typeof args !== "object" || Array.isArray(args)) {
      return false;
    }
    const record = args as Record<string, unknown>;
    const action = record.action ?? record.decision ?? record.decidir;
    return action === "approve" || action === "reject" || action === "decidir";
  }

  private async listInbox(
    principal: GestaoOwnerPrincipal,
    grants: readonly GestaoVinculoGrant[],
    args: unknown,
  ): Promise<Record<string, unknown>> {
    const input = gestaoOwnerListInboxInputSchema.parse(args ?? {});
    const page = await this.deps.inbox.listReceived({
      ownerUserId: principal.userId,
      filters: {
        ...(input.status ? { status: input.status } : {}),
        ...(input.agentId ? { agentId: input.agentId } : {}),
        ...(input.cursor ? { cursor: input.cursor } : {}),
        pageSize: input.pageSize ?? DEFAULT_PAGE_SIZE,
      },
      grantedAgentIds: grantedOwnerAgentIds(grants),
    });
    for (const item of page.items) this.assertAgentGrant(grants, item.pedido.agentId);
    return {
      items: page.items.map((item) => ({
        requestId: item.pedido.requestId,
        roundId: item.pedido.roundId,
        publicRef: item.publicRef,
        revision: item.pedido.revision,
        agentId: item.pedido.agentId,
        agentName: item.agentName,
        accountName: item.accountName,
        estado: item.pedido.estado,
        eligibleActions: item.pedido.eligibleActions.filter((action) => action !== "decidir"),
      })),
      complete: page.complete,
      nextCursor: page.nextCursor,
      total: page.total,
    };
  }

  private async listAgents(
    principal: GestaoOwnerPrincipal,
    grants: readonly GestaoVinculoGrant[],
    args: unknown,
  ): Promise<Record<string, unknown>> {
    const input = gestaoOwnerListAgentsInputSchema.parse(args ?? {});
    const granted = grantedOwnerAgentIds(grants);
    const page = await this.deps.inbox.listReceived({
      ownerUserId: principal.userId,
      filters: { pageSize: 30 },
      grantedAgentIds: granted,
    });
    const byId = new Map<string, { agentId: string; displayName: string; inboxCount: number }>();
    for (const agentId of granted) {
      byId.set(agentId, { agentId, displayName: agentId, inboxCount: 0 });
    }
    for (const item of page.items) {
      const current = byId.get(item.pedido.agentId);
      if (!current) throw fail("GESTAO_FORBIDDEN", 403, "Agente fora da concessão.");
      current.displayName = item.agentName || current.displayName;
      current.inboxCount += 1;
      byId.set(item.pedido.agentId, current);
    }
    const all = [...byId.values()].sort((a, b) => a.agentId.localeCompare(b.agentId));
    const pageSize = input.pageSize ?? DEFAULT_PAGE_SIZE;
    const start = input.cursor ? all.findIndex((row) => row.agentId === input.cursor) + 1 : 0;
    const slice = all.slice(Math.max(0, start), Math.max(0, start) + pageSize);
    const last = slice.at(-1);
    return {
      items: slice,
      complete: Math.max(0, start) + slice.length >= all.length,
      nextCursor: last && Math.max(0, start) + slice.length < all.length ? last.agentId : null,
      total: all.length,
      catalog: false,
    };
  }

  private async prepare(
    principal: GestaoOwnerPrincipal,
    grants: readonly GestaoVinculoGrant[],
    args: unknown,
  ): Promise<Record<string, unknown>> {
    const input = gestaoOwnerPrepareInputSchema.parse(args);
    const item = await this.requireOwned(principal.userId, input.requestId);
    this.assertAgentGrant(grants, item.pedido.agentId);
    if (item.pedido.revision !== input.expectedRevision) {
      throw fail("GESTAO_VERSION_CONFLICT", 409, "A revisão não corresponde à rodada vigente.");
    }
    if (input.publicRoundRef && input.publicRoundRef !== item.publicRef) {
      throw fail("GESTAO_VERSION_CONFLICT", 409, "A revisão não corresponde à rodada vigente.");
    }
    const origin = new URL(this.deps.publicBaseUrl).origin;
    const expiresAtMs = this.now().getTime() + GESTAO_OWNER_REVIEW_TTL_MS;
    this.reviews.set(item.pedido.requestId, {
      revision: item.pedido.revision,
      expiresAtMs,
      publicRef: item.publicRef,
    });
    const expiresAt = new Date(expiresAtMs).toISOString();
    return {
      requestId: item.pedido.requestId,
      revision: item.pedido.revision,
      roundId: item.pedido.roundId,
      publicRef: item.publicRef,
      estado: item.pedido.estado,
      reviewUrl: `${origin}/confirmacao/${item.pedido.requestId}`,
      nextAction: "confirmar_no_navegador",
      expiresAt,
    };
  }

  async issueHumanConfirmationForm(
    principal: GestaoOwnerPrincipal,
    requestId: string,
  ): Promise<{
    requestId: string;
    revision: number;
    estado: string;
    publicRef: string;
    csrf: string;
    attemptId: string;
    expiresAt: string;
  }> {
    const preview = await this.previewReview(principal, requestId);
    this.assertLivePreparation(requestId, preview.revision);
    const prepared = this.reviews.get(requestId);
    if (prepared === undefined) {
      throw fail("GESTAO_FORBIDDEN", 403, "A preparação da revisão expirou.");
    }
    const csrf = randomUUID();
    prepared.csrf = csrf;
    return {
      requestId: preview.requestId,
      revision: preview.revision,
      estado: preview.estado,
      publicRef: prepared.publicRef,
      csrf,
      attemptId: randomUUID(),
      expiresAt: new Date(prepared.expiresAtMs).toISOString(),
    };
  }

  assertHumanConfirmationCsrf(requestId: string, csrf: string): void {
    const prepared = this.reviews.get(requestId);
    const expected = prepared?.csrf ?? "";
    const provided = Buffer.from(csrf);
    const target = Buffer.from(expected);
    if (
      expected.length === 0 ||
      provided.length !== target.length ||
      !timingSafeEqual(provided, target)
    ) {
      throw fail("GESTAO_FORBIDDEN", 403, "A confirmação humana não corresponde à preparação.");
    }
  }

  private async requireOwned(
    ownerUserId: string,
    requestId: string,
  ): Promise<Awaited<ReturnType<GestaoOwnerInboxPort["readReceived"]>> & object> {
    const item = await this.deps.inbox.readReceived({ ownerUserId, requestId });
    if (!item) {
      throw fail("GESTAO_FORBIDDEN", 403, "Pedido indisponível neste perfil.");
    }
    if (item.ownerUserId !== ownerUserId) {
      throw fail("GESTAO_FORBIDDEN", 403, "Pedido indisponível neste perfil.");
    }
    return item;
  }

  private assertLivePreparation(requestId: string, revision: number): void {
    const prepared = this.reviews.get(requestId);
    if (prepared?.revision !== revision || this.now().getTime() >= (prepared?.expiresAtMs ?? 0)) {
      throw fail("GESTAO_FORBIDDEN", 403, "A preparação da revisão expirou.");
    }
  }

  private assertAgentGrant(grants: readonly GestaoVinculoGrant[], agentId: string): void {
    const allowed = grantedOwnerAgentIds(grants);
    if (!allowed.includes(agentId)) {
      throw fail("GESTAO_FORBIDDEN", 403, "O agente está fora do escopo desta concessão.");
    }
  }

  private ok(structured: Record<string, unknown>): GestaoOwnerToolResult {
    return { isError: false, structured };
  }

  private denied(message: string): GestaoOwnerToolResult {
    const error = fail("GESTAO_FORBIDDEN", 403, message);
    this.logDenial(error);
    return {
      isError: true,
      structured: {
        code: error.code,
        message: error.message,
        supportId: error.supportId,
        retry: false,
      },
    };
  }

  private logDenial(error: GestaoOwnerFailure): void {
    this.deps.logger?.warn("gestao_owner_tool_denied", {
      code: error.code,
      supportId: error.supportId,
      authorizationReason: "permission_denied",
    });
  }
}

export const gestaoOwnerKnownToolNames = (): readonly string[] => GESTAO_OWNER_TOOL_NAMES;
