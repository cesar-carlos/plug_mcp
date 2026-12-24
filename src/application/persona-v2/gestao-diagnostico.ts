import { randomUUID } from "node:crypto";
import {
  GESTAO_F04_AUTHORIZED_RPC,
  GESTAO_F04_F07_RPC,
  GESTAO_F04_F08_RPC,
  GESTAO_F04_M04_RPC,
  GESTAO_F04_PERSONAL_PROFILE_KEYS,
  type GestaoCapacidadeSessao,
  type GestaoComandoItem,
  type GestaoComandoLote,
  type GestaoDiagnosticoEtapa,
  type GestaoDiagnosticoHub,
  type GestaoF04AuthorizedRpc,
  type GestaoF04StubSlice,
  type GestaoPerfilVivo,
  type GestaoRedisMotivo,
  type GestaoSaudeAgente,
} from "../../domain/persona-v2/gestao/diagnostico.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type {
  GestaoDiagnosticoHubPort,
  GestaoDiagnosticoSessao,
  GestaoHubHealthKind,
} from "../../domain/ports/gestao-diagnostico.port.js";

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const personalKeySet = new Set<string>(GESTAO_F04_PERSONAL_PROFILE_KEYS);
const authorizedSet = new Set<string>(GESTAO_F04_AUTHORIZED_RPC);
const f07Set = new Set<string>(GESTAO_F04_F07_RPC);
const f08Set = new Set<string>(GESTAO_F04_F08_RPC);
const m04Set = new Set<string>(GESTAO_F04_M04_RPC);

const HEALTH_KIND: Record<GestaoDiagnosticoEtapa, GestaoHubHealthKind> = {
  conectividade: "ping",
  processo: "live",
  redis: "redis",
  prontidao: "ready",
  estado_geral: "health",
};

interface NegotiatedSession {
  readonly subjectId: string;
  readonly apiVersion: string;
  readonly methods: readonly GestaoF04AuthorizedRpc[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAuthorizedRpc = (value: string): value is GestaoF04AuthorizedRpc =>
  authorizedSet.has(value);

export const stubSliceFor = (method: string): GestaoF04StubSlice | null => {
  if (f07Set.has(method)) {
    return "F07";
  }
  if (f08Set.has(method)) {
    return "F08";
  }
  if (m04Set.has(method)) {
    return "M04";
  }
  return null;
};

export const stripPersonalProfile = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => stripPersonalProfile(item));
  }
  if (!isRecord(value)) {
    return value;
  }
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (personalKeySet.has(key)) {
      continue;
    }
    next[key] = stripPersonalProfile(item);
  }
  return next;
};

const jsonRpcId = (value: unknown): string | number | null => {
  if (typeof value === "string" || typeof value === "number") {
    return value;
  }
  return null;
};

export class GestaoDiagnostico {
  private readonly negotiated = new Map<string, NegotiatedSession>();

  constructor(private readonly hub: GestaoDiagnosticoHubPort) {}

  async requireSession(accessToken: string): Promise<GestaoDiagnosticoSessao> {
    const session = await this.hub.resolveSession(accessToken);
    if (!session) {
      throw new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), "Sessão ausente.");
    }
    return session;
  }

  async probe(accessToken: string, etapa: GestaoDiagnosticoEtapa): Promise<GestaoDiagnosticoHub> {
    await this.requireSession(accessToken);
    const probe = await this.hub.probeHealth(HEALTH_KIND[etapa]);
    const redisReason =
      etapa === "redis" ? this.redisReason(probe.payload, probe.httpStatus) : null;
    const available = probe.httpStatus === 200;
    return {
      kind: etapa,
      origem: "hub",
      httpStatus: probe.httpStatus,
      available,
      impliesReady: false,
      impliesAgent: false,
      checkedAt: this.checkedAt(probe.payload),
      redisReason,
      summary: this.summary(etapa, available, redisReason),
    };
  }

  async discover(
    accessToken: string,
    agentId: string,
    apiVersionHint?: string,
  ): Promise<GestaoCapacidadeSessao> {
    const session = await this.requireSession(accessToken);
    this.assertAgentId(agentId);
    const lote = await this.dispatchAuthorized(session, accessToken, agentId, [
      {
        jsonrpc: "2.0",
        id: "discover",
        method: "rpc.discover",
        api_version: apiVersionHint,
        params: {},
      },
    ]);
    const item = lote.items[0];
    if (!item?.success) {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        randomUUID(),
        "A instalação não devolveu capacidades.",
      );
    }
    const discovered = this.parseDiscover(item.result, session.grantedMethods, agentId);
    this.negotiated.set(accessToken, {
      subjectId: session.subjectId,
      apiVersion: discovered.apiVersion,
      methods: discovered.methods,
    });
    return discovered;
  }

  async agentHealth(accessToken: string, agentId: string): Promise<GestaoSaudeAgente> {
    const session = await this.requireSession(accessToken);
    this.assertAgentId(agentId);
    this.requireNegotiated(accessToken, session.subjectId);
    const lote = await this.dispatchAuthorized(session, accessToken, agentId, [
      {
        jsonrpc: "2.0",
        id: "health",
        method: "agent.getHealth",
        api_version: this.negotiated.get(accessToken)?.apiVersion,
        params: {},
      },
    ]);
    const item = lote.items[0];
    if (!item) {
      throw new GestaoFailure("GESTAO_UNAVAILABLE", 503, randomUUID(), "Diagnóstico incompleto.");
    }
    return {
      kind: "saude_agente",
      origem: "agente",
      hubAvailable: item.origem === "agente" || item.error?.message !== "O hub está indisponível.",
      agentReachable: item.success,
      agentId,
      snapshot: item.success && isRecord(item.result) ? item.result : null,
    };
  }

  async liveProfile(accessToken: string, agentId: string): Promise<GestaoPerfilVivo> {
    const session = await this.requireSession(accessToken);
    this.assertAgentId(agentId);
    this.requireNegotiated(accessToken, session.subjectId);
    const lote = await this.dispatchAuthorized(session, accessToken, agentId, [
      {
        jsonrpc: "2.0",
        id: "profile",
        method: "agent.getProfile",
        api_version: this.negotiated.get(accessToken)?.apiVersion,
        params: {},
      },
    ]);
    const item = lote.items[0];
    if (!item?.success || !isRecord(item.result)) {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        randomUUID(),
        "O perfil vivo da instalação não está disponível.",
      );
    }
    const stripped = stripPersonalProfile(item.result);
    const profile = isRecord(stripped) ? stripped : {};
    return {
      kind: "perfil_vivo",
      origem: "agente",
      catalogConsulted: false,
      agentId,
      profile,
      profileVersion: this.optionalInt(profile.profileVersion ?? profile.profile_version),
      installationVersion: this.optionalInt(
        profile.installationVersion ?? profile.installation_version,
      ),
    };
  }

  async commands(
    accessToken: string,
    input: { readonly agentId: string; readonly command: unknown },
  ): Promise<GestaoComandoLote> {
    const session = await this.requireSession(accessToken);
    this.assertAgentId(input.agentId);
    const items = this.asCommandList(input.command);
    const hasDiscover = items.some((item) => item.method === "rpc.discover");
    if (!hasDiscover) {
      this.requireNegotiated(accessToken, session.subjectId);
    }
    return this.dispatchAuthorized(session, accessToken, input.agentId, items);
  }

  private async dispatchAuthorized(
    session: GestaoDiagnosticoSessao,
    accessToken: string,
    agentId: string,
    commands: readonly Record<string, unknown>[],
  ): Promise<GestaoComandoLote> {
    const live = this.negotiated.get(accessToken);
    const items: GestaoComandoItem[] = [];
    const authorizedToSend: Record<string, unknown>[] = [];
    const sendIndex: number[] = [];

    commands.forEach((command, index) => {
      const method = typeof command.method === "string" ? command.method : "";
      const id = jsonRpcId(command.id);
      if (command.id === null || command.id === undefined) {
        items[index] = this.itemError(
          id,
          method,
          "hub",
          "GESTAO_VALIDATION",
          null,
          "Notificações JSON-RPC não comprovam efeito.",
        );
        return;
      }
      const slice = stubSliceFor(method);
      if (slice) {
        items[index] = this.itemError(
          id,
          method,
          "hub",
          "GESTAO_UNAVAILABLE",
          slice,
          this.stubMessage(slice, method),
        );
        return;
      }
      if (!isAuthorizedRpc(method) || !session.grantedMethods.includes(method)) {
        items[index] = this.itemError(
          id,
          method,
          "hub",
          "GESTAO_FORBIDDEN",
          null,
          "Método não autorizado nesta sessão.",
        );
        return;
      }
      const commandVersion =
        typeof command.api_version === "string" ? command.api_version : undefined;
      if (
        method !== "rpc.discover" &&
        live &&
        commandVersion &&
        commandVersion !== live.apiVersion
      ) {
        items[index] = this.itemError(
          id,
          method,
          "hub",
          "GESTAO_VERSION_CONFLICT",
          null,
          "A versão não coincide com a sessão viva.",
        );
        return;
      }
      sendIndex.push(index);
      authorizedToSend.push({
        ...command,
        jsonrpc: "2.0",
        ...(live && method !== "rpc.discover" ? { api_version: live.apiVersion } : {}),
      });
    });

    if (authorizedToSend.length > 0) {
      const remote = await this.hub.sendCommand({
        accessToken,
        agentId,
        command: authorizedToSend.length === 1 ? authorizedToSend[0] : authorizedToSend,
      });
      if (remote.httpStatus === 202) {
        sendIndex.forEach((index, offset) => {
          const command = authorizedToSend[offset];
          items[index] = this.itemError(
            jsonRpcId(command?.id),
            typeof command?.method === "string" ? command.method : "",
            "hub",
            "GESTAO_OUTCOME_UNKNOWN",
            null,
            "HTTP 202 de transporte não comprova execução.",
          );
        });
      } else {
        const remoteItems = this.remoteItems(remote, authorizedToSend);
        sendIndex.forEach((index, offset) => {
          const mapped = remoteItems[offset];
          if (mapped) {
            items[index] = mapped;
          }
        });
      }
      if (remote.httpStatus === 200) {
        this.maybeStoreDiscover(accessToken, session, agentId, items);
      }
    }

    return {
      kind: "comando_lote",
      agentId,
      httpStatus: 200,
      executionProven: items.every((item) => item?.success === true),
      notificationAccepted: false,
      apiVersion: this.negotiated.get(accessToken)?.apiVersion ?? null,
      items: items.map(
        (item, index) =>
          item ??
          this.itemError(
            jsonRpcId(commands[index]?.id),
            typeof commands[index]?.method === "string" ? commands[index].method : "",
            "hub",
            "GESTAO_UNAVAILABLE",
            null,
            "Resposta ausente por item.",
          ),
      ),
    };
  }

  private maybeStoreDiscover(
    accessToken: string,
    session: GestaoDiagnosticoSessao,
    agentId: string,
    items: readonly (GestaoComandoItem | undefined)[],
  ): void {
    void agentId;
    for (const item of items) {
      if (item?.method === "rpc.discover" && item.success) {
        const discovered = this.parseDiscover(item.result, session.grantedMethods, agentId);
        this.negotiated.set(accessToken, {
          subjectId: session.subjectId,
          apiVersion: discovered.apiVersion,
          methods: discovered.methods,
        });
      }
    }
  }

  private parseDiscover(
    result: unknown,
    granted: readonly GestaoF04AuthorizedRpc[],
    agentId: string,
  ): GestaoCapacidadeSessao {
    const record = isRecord(result) ? result : {};
    const advertised = this.advertisedMethods(record);
    const methods = GESTAO_F04_AUTHORIZED_RPC.filter(
      (method) => granted.includes(method) && advertised.includes(method),
    );
    const apiVersion =
      typeof record.api_version === "string"
        ? record.api_version
        : typeof record.apiVersion === "string"
          ? record.apiVersion
          : "2.11.2";
    return {
      kind: "descoberta",
      origem: "agente",
      agentId,
      apiVersion,
      methods,
      actionIoHomologation: false,
      catalogVersion: null,
    };
  }

  private advertisedMethods(record: Record<string, unknown>): readonly string[] {
    const methods = record.methods;
    if (!Array.isArray(methods)) {
      return [...GESTAO_F04_AUTHORIZED_RPC];
    }
    return methods.filter((item): item is string => typeof item === "string");
  }

  private remoteItems(
    remote: {
      readonly httpStatus: 200 | 202 | 404 | 503;
      readonly hubAvailable: boolean;
      readonly agentReachable: boolean;
      readonly envelope: unknown;
    },
    sent: readonly Record<string, unknown>[],
  ): readonly GestaoComandoItem[] {
    if (remote.httpStatus === 404) {
      return sent.map((command) =>
        this.itemError(
          jsonRpcId(command.id),
          typeof command.method === "string" ? command.method : "",
          "hub",
          "GESTAO_UNAVAILABLE",
          null,
          "O hub não reconhece o agente nesta instância.",
        ),
      );
    }
    if (remote.httpStatus === 503 && !remote.hubAvailable) {
      return sent.map((command) =>
        this.itemError(
          jsonRpcId(command.id),
          typeof command.method === "string" ? command.method : "",
          "hub",
          "GESTAO_UNAVAILABLE",
          null,
          "O hub está indisponível.",
        ),
      );
    }
    const envelope = remote.envelope;
    const rpcItems = this.extractRpcItems(envelope, sent);
    return rpcItems.map((rpc, index) => {
      const command = sent[index];
      const method = typeof command?.method === "string" ? command.method : "";
      const id = jsonRpcId(command?.id);
      if (!remote.agentReachable || rpc.error) {
        return this.itemError(
          id,
          method,
          remote.hubAvailable ? "agente" : "hub",
          "GESTAO_UNAVAILABLE",
          null,
          remote.hubAvailable ? "O agente não devolveu o comando." : "O hub está indisponível.",
        );
      }
      const result = method === "agent.getProfile" ? stripPersonalProfile(rpc.result) : rpc.result;
      return {
        id,
        method,
        success: true,
        origem: "agente",
        error: null,
        result,
      };
    });
  }

  private extractRpcItems(
    envelope: unknown,
    sent: readonly Record<string, unknown>[],
  ): readonly { readonly result?: unknown; readonly error?: unknown }[] {
    const root = isRecord(envelope) ? envelope : {};
    const response = isRecord(root.response) ? root.response : root;
    if (response.type === "batch" && Array.isArray(response.items)) {
      return response.items.map((item) => (isRecord(item) ? item : {}));
    }
    if (response.type === "single" && isRecord(response.item)) {
      return [response.item];
    }
    if (Array.isArray(envelope)) {
      return envelope.map((item) => (isRecord(item) ? item : {}));
    }
    if (isRecord(envelope) && ("result" in envelope || "error" in envelope)) {
      return [envelope];
    }
    return sent.map(() => ({ result: envelope }));
  }

  private requireNegotiated(accessToken: string, subjectId: string): NegotiatedSession {
    const live = this.negotiated.get(accessToken);
    if (live?.subjectId !== subjectId) {
      throw new GestaoFailure(
        "GESTAO_CONTRACT_VERSION_MISSING",
        409,
        randomUUID(),
        "Negocie rpc.discover nesta sessão viva antes do comando.",
      );
    }
    return live;
  }

  private asCommandList(command: unknown): Record<string, unknown>[] {
    if (Array.isArray(command)) {
      if (command.length < 1 || command.length > 32) {
        throw new GestaoFailure(
          "GESTAO_LIMIT_EXCEEDED",
          413,
          randomUUID(),
          "Informe de 1 a 32 comandos.",
        );
      }
      return command.map((item) => {
        if (!isRecord(item)) {
          throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "Comando inválido.");
        }
        return item;
      });
    }
    if (!isRecord(command)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "Comando inválido.");
    }
    return [command];
  }

  private itemError(
    id: string | number | null,
    method: string,
    origem: "hub" | "agente",
    code: string,
    slice: GestaoF04StubSlice | null,
    message: string,
  ): GestaoComandoItem {
    return {
      id,
      method,
      success: false,
      origem,
      error: { code, slice, message },
      result: null,
    };
  }

  private stubMessage(slice: GestaoF04StubSlice, method: string): string {
    if (slice === "F07") {
      return `${method} pertence a F07 e não está habilitado nesta fatia.`;
    }
    if (slice === "F08") {
      return `${method} pertence a F08 e não está habilitado nesta fatia.`;
    }
    return `${method} não pertence ao diagnóstico F04.`;
  }

  private redisReason(
    payload: Readonly<Record<string, unknown>>,
    status: 200 | 503,
  ): GestaoRedisMotivo {
    const modules = isRecord(payload.modules) ? payload.modules : null;
    if (modules) {
      const reasons = Object.values(modules).map((module) =>
        isRecord(module) && typeof module.reason === "string" ? module.reason : null,
      );
      if (reasons.includes("circuit_open")) {
        return "circuit_open";
      }
      if (reasons.includes("disconnected")) {
        return "disconnected";
      }
      if (status === 200 && reasons.every((reason) => reason === "skipped" || reason === null)) {
        return reasons.some((reason) => reason === "skipped") ? "skipped" : "ok";
      }
    }
    if (typeof payload.reason === "string" && payload.reason === "skipped") {
      return "skipped";
    }
    if (status === 200) {
      return payload.status === "ok" ? "ok" : "skipped";
    }
    return "disconnected";
  }

  private checkedAt(payload: Readonly<Record<string, unknown>>): string {
    return typeof payload.timestamp === "string" ? payload.timestamp : new Date().toISOString();
  }

  private summary(
    etapa: GestaoDiagnosticoEtapa,
    available: boolean,
    redisReason: GestaoRedisMotivo | null,
  ): string {
    if (etapa === "conectividade") {
      return available
        ? "O hub respondeu ao ping. Isso não prova prontidão, Redis nem o agente."
        : "O hub não respondeu ao ping.";
    }
    if (etapa === "processo") {
      return available
        ? "O processo do hub está vivo. Isso não prova aptidão para atender."
        : "O processo do hub não respondeu.";
    }
    if (etapa === "redis") {
      if (redisReason === "skipped") {
        return "Redis não está configurado neste módulo.";
      }
      if (redisReason === "circuit_open") {
        return "O circuito Redis está aberto.";
      }
      if (redisReason === "disconnected") {
        return "Redis está configurado e falhou.";
      }
      return "Redis ativo.";
    }
    if (etapa === "prontidao") {
      return available
        ? "O hub declara prontidão para atender."
        : "O hub não está pronto. Distinto do ping.";
    }
    return available ? "Estado geral verificado." : "Estado geral degradado.";
  }

  private optionalInt(value: unknown): number | null {
    return typeof value === "number" && Number.isInteger(value) ? value : null;
  }

  private assertAgentId(agentId: string): void {
    if (!uuidRe.test(agentId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "agentId inválido.");
    }
  }
}
