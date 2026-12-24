import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import {
  GESTAO_F07_AUTHORIZED_RPC,
  GESTAO_F07_F04_RPC,
  GESTAO_F07_F08_RPC,
  GESTAO_F07_INPUT_BLOCK_BYTES,
  GESTAO_F07_IO_RPC,
  GESTAO_F07_LONG_WAIT_MS,
  GESTAO_F07_MAX_COMMANDS,
  GESTAO_F07_OUTPUT_PAGE_BYTES,
  type GestaoAcaoPublicada,
  type GestaoAcaoStatus,
  type GestaoCapacidadeSessao,
  type GestaoCatalogoAcao,
  type GestaoComandoItem,
  type GestaoComandoLote,
  type GestaoConciliacaoAcao,
  type GestaoEntradaAcao,
  type GestaoEstadoEntrada,
  type GestaoExecucaoAcao,
  type GestaoF07AuthorizedRpc,
  type GestaoF07StubSlice,
  type GestaoSaidaAcao,
  type GestaoValidacaoAcao,
} from "../../domain/persona-v2/gestao/acoes.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type {
  GestaoAcoesHubPort,
  GestaoAcoesSessao,
  GestaoHubCommandResult,
} from "../../domain/ports/gestao-acoes.port.js";

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const authorizedSet = new Set<string>(GESTAO_F07_AUTHORIZED_RPC);
const f04Set = new Set<string>(GESTAO_F07_F04_RPC);
const f08Set = new Set<string>(GESTAO_F07_F08_RPC);
const ioSet = new Set<string>(GESTAO_F07_IO_RPC);

const digest = (payload: string) => createHash("sha256").update(payload).digest("hex");
const unavailable = () =>
  new GestaoFailure(
    "GESTAO_UNAVAILABLE",
    503,
    randomUUID(),
    "Sem confirmação da instalação. Consulte o estado antes de prosseguir.",
  );
interface NegotiatedSession {
  readonly agentId: string;
  readonly clientId: string;
  readonly io: boolean;
  readonly consumerId: string;
  readonly apiVersion: string;
  readonly methods: readonly ("rpc.discover" | GestaoF07AuthorizedRpc)[];
  readonly negotiatedAtMs: number;
}

interface StoredInput {
  readonly messageId: string;
  sequence: number;
  hash: string;
  accepted: boolean;
  closed: boolean;
}

interface StoredOutput {
  offsets: { stdout: number; stderr: number };
  ended: boolean;
  nextSequence: number;
  complete: boolean;
  expired: boolean;
  bytes: number;
}

interface StoredExecution {
  readonly fingerprint: string;
  readonly io: boolean;
  nextInput: number;
  closed: boolean;
  busy: boolean;
  readonly executionId: string;
  readonly consumerId: string;
  readonly clientId: string;
  readonly agentId: string;
  readonly actionId: string;
  readonly intentKey: string;
  status: GestaoAcaoStatus;
  cancelRequested: boolean;
  cancelConfirmed: boolean;
  executionProven: boolean;
  receipt: Record<string, unknown> | null;
  readonly inputs: Map<string, StoredInput>;
  readonly output: StoredOutput;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAuthorizedRpc = (value: string): value is GestaoF07AuthorizedRpc =>
  authorizedSet.has(value);

const jsonRpcId = (value: unknown): string | number | null => {
  if (typeof value === "string" || typeof value === "number") {
    return value;
  }
  return null;
};

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const asInt = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

export const stubSliceFor = (method: string): GestaoF07StubSlice | null => {
  if (f04Set.has(method)) {
    return "F04";
  }
  if (f08Set.has(method)) {
    return "F08";
  }
  return null;
};

export const requiresActionIo = (method: string, params: unknown): boolean => {
  if (ioSet.has(method)) {
    return true;
  }
  return (
    (method === "agent.action.run" || method === "agent.action.validateRun") &&
    isRecord(params) &&
    Object.hasOwn(params, "io")
  );
};

export class GestaoAcoes {
  private readonly negotiated = new Map<string, NegotiatedSession>();
  private readonly executions = new Map<string, StoredExecution>();
  private readonly intentIndex = new Map<string, string>();

  constructor(
    private readonly hub: GestaoAcoesHubPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async requireSession(accessToken: string): Promise<GestaoAcoesSessao> {
    const session = await this.hub.resolveSession(accessToken);
    if (!session) {
      throw new GestaoFailure("GESTAO_AUTH_REQUIRED", 401, randomUUID(), "Sessão ausente.");
    }
    if (session.kind === "source") {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "O token técnico da base não autoriza ações da instalação.",
      );
    }
    return session;
  }

  async discover(
    accessToken: string,
    agentId: string,
    apiVersionHint?: string,
  ): Promise<GestaoCapacidadeSessao> {
    const session = await this.requireSession(accessToken);
    this.assertAgentId(agentId);
    this.negotiated.delete(digest(accessToken));
    const lote = await this.dispatchTransport(session, accessToken, agentId, [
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
        "A instalação não devolveu capacidades. Hub isolado sem socket vivo devolve 503.",
      );
    }
    const discovered = this.parseDiscover(item.result, session.grantedMethods, agentId);
    this.negotiated.set(digest(accessToken), {
      consumerId: session.consumerId,
      agentId,
      clientId: session.clientId,
      io: discovered.actionIoHomologation,
      apiVersion: discovered.apiVersion,
      methods: discovered.methods,
      negotiatedAtMs: this.now().getTime(),
    });
    return discovered;
  }

  async listAvailable(
    accessToken: string,
    agentId: string,
    input: Record<string, unknown> = {},
  ): Promise<GestaoCatalogoAcao> {
    await this.requireAuthorized(accessToken, agentId, "agent.action.listAvailable");
    this.assertIoAuthorized("agent.action.listAvailable", {});
    const page = z
      .object({
        page_size: z.int().min(1).max(50).default(20),
        cursor: z.string().min(1).max(128).optional(),
      })
      .safeParse(input);
    if (!page.success) throw unavailable();
    const { result, session } = await this.rpc(
      accessToken,
      agentId,
      "agent.action.listAvailable",
      page.data,
    );
    const parsed = z
      .object({
        actions: z
          .array(z.object({ action_id: z.string().min(1).max(128), io_eligible: z.boolean() }))
          .max(page.data.page_size),
        next_cursor: z.string().min(1).max(128).nullable(),
      })
      .safeParse(result);
    if (!parsed.success) throw unavailable();
    const actions: GestaoAcaoPublicada[] = parsed.data.actions
      .filter((a) => session.grantedActionIds.includes(a.action_id))
      .map((a) => ({
        actionId: a.action_id,
        published: true,
        ioEligible: a.io_eligible,
        granted: true,
      }));
    return {
      kind: "catalogo",
      bilateralCatalog: true,
      actionIoHomologation: true,
      ioEligibilityInferred: false,
      actions,
      nextCursor: parsed.data.next_cursor,
    };
  }
  async validateRun(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
  ): Promise<GestaoValidacaoAcao> {
    const session = await this.requireAuthorized(accessToken, agentId, "agent.action.validateRun");
    const actionId = this.requireActionId(params);
    const ioRequested = Object.hasOwn(params, "io");
    if (ioRequested) {
      if (!this.requireNegotiated(accessToken, session.consumerId).io) throw unavailable();
      this.assertIoAuthorized("agent.action.validateRun", params);
    }
    this.assertGrantedAction(session, actionId);
    const before = this.executions.size;
    const remote = await this.forwardIfReachable(accessToken, agentId, {
      jsonrpc: "2.0",
      id: "validate",
      method: "agent.action.validateRun",
      params,
    });
    if (this.executions.size !== before) {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        randomUUID(),
        "A validação não pode iniciar execução.",
      );
    }
    const proof = this.result(remote, agentId, "validate");
    if (proof?.valid !== true || proof.action_id !== actionId) {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        randomUUID(),
        "O hub isolado não comprovou o contrato da ação.",
      );
    }
    return {
      kind: "validacao",
      actionId,
      valid: true,
      started: false,
      approved: false,
      ioRequested,
      ioAuthorized: ioRequested ? this.hub.actionIoHomologation : false,
    };
  }

  async run(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
  ): Promise<GestaoExecucaoAcao> {
    const session = await this.requireAuthorized(accessToken, agentId, "agent.action.run");
    const actionId = this.requireActionId(params);
    const intentKey = this.requireIntentKey(params);
    if (Object.hasOwn(params, "io")) {
      if (!this.requireNegotiated(accessToken, session.consumerId).io) throw unavailable();
      this.assertIoAuthorized("agent.action.run", params);
    }
    this.assertGrantedAction(session, actionId);
    const existingId = this.intentIndex.get(
      this.intentScope(session, agentId, actionId, intentKey),
    );
    const fingerprint = digest(JSON.stringify([params.trigger_id, params.io]));
    if (existingId) {
      const previous = this.requireOwned(existingId, session, agentId);
      if (previous.fingerprint !== fingerprint)
        throw new GestaoFailure(
          "GESTAO_VERSION_CONFLICT",
          409,
          randomUUID(),
          "A intenção já tem outro conteúdo.",
        );
      return this.toExecution(previous);
    }
    const executionId = randomUUID();
    const stored: StoredExecution = {
      executionId,
      consumerId: session.consumerId,
      clientId: session.clientId,
      agentId,
      actionId,
      intentKey,
      status: "running",
      cancelRequested: false,
      cancelConfirmed: false,
      executionProven: false,
      receipt: null,
      inputs: new Map(),
      fingerprint,
      io: Object.hasOwn(params, "io"),
      nextInput: 0,
      closed: false,
      busy: false,
      output: {
        offsets: { stdout: 0, stderr: 0 },
        ended: false,
        nextSequence: 0,
        complete: false,
        expired: false,
        bytes: 0,
      },
    };
    this.executions.set(executionId, stored);
    this.intentIndex.set(this.intentScope(session, agentId, actionId, intentKey), executionId);
    const remote = await this.forwardIfReachable(accessToken, agentId, {
      jsonrpc: "2.0",
      id: "run",
      method: "agent.action.run",
      params: { ...params, action_id: actionId, idempotency_key: intentKey },
    });
    if (!remote || remote.httpStatus === 503 || !remote.hubAvailable) {
      stored.status = "unavailable";
      stored.executionProven = false;
    } else if (remote.httpStatus === 202) {
      stored.status = "unavailable";
      stored.executionProven = false;
    } else if (remote.httpStatus === 200 && remote.agentReachable) {
      const response = this.result(remote, agentId, "run");
      if (
        response?.action_id === actionId &&
        asString(response.execution_id) &&
        (!stored.io || (isRecord(response.io) && asInt(response.io.next_input_sequence) !== null))
      ) {
        stored.executionProven = true;
        stored.receipt = { execution_id: response.execution_id, action_id: actionId };
        if (isRecord(response.io)) {
          stored.nextInput = asInt(response.io.next_input_sequence) ?? 0;
          stored.closed = response.io.stdin_state !== "open";
        }
      } else stored.status = "unavailable";
    } else {
      stored.status = "unavailable";
    }

    return this.toExecution(stored);
  }

  async getExecution(
    accessToken: string,
    agentId: string,
    executionId: string,
  ): Promise<GestaoExecucaoAcao> {
    const session = await this.requireAuthorized(accessToken, agentId, "agent.action.getExecution");
    const stored = this.requireOwned(executionId, session, agentId);
    if (stored.agentId !== agentId) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Execução de outra origem.");
    }
    return this.toExecution(stored);
  }

  async cancel(
    accessToken: string,
    agentId: string,
    executionId: string,
  ): Promise<GestaoExecucaoAcao> {
    const session = await this.requireAuthorized(accessToken, agentId, "agent.action.cancel");
    const stored = this.requireOwned(executionId, session, agentId);
    stored.cancelRequested = true;
    stored.status = stored.status === "cancelled" ? "cancelled" : "cancel_requested";
    const remote = await this.forwardIfReachable(accessToken, agentId, {
      jsonrpc: "2.0",
      id: "cancel",
      method: "agent.action.cancel",
      params: { execution_id: stored.receipt?.execution_id },
    });
    if (this.result(remote, agentId, "cancel")?.cancelled === true) {
      stored.cancelConfirmed = true;
      stored.status = "cancelled";
    }
    return this.toExecution(stored);
  }

  async findExecution(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
  ): Promise<GestaoConciliacaoAcao> {
    const session = await this.requireAuthorized(
      accessToken,
      agentId,
      "agent.action.findExecution",
    );
    this.assertIoAuthorized("agent.action.findExecution", params);
    const actionId = this.requireActionId(params);
    this.assertGrantedAction(session, actionId);
    const intentKey = this.requireIntentKey(params);
    const existingId = this.intentIndex.get(
      this.intentScope(session, agentId, actionId, intentKey),
    );
    if (!existingId) {
      return { kind: "conciliacao", found: false, retryAuthorized: false, execution: null };
    }
    const stored = this.requireOwned(existingId, session, agentId);
    const { result, session: fresh } = await this.rpc(
      accessToken,
      agentId,
      "agent.action.findExecution",
      { action_id: actionId, idempotency_key: intentKey },
    );
    this.requireOwned(existingId, fresh, agentId);
    if (
      result.found !== true ||
      !asString(result.execution_id) ||
      result.execution_id !== stored.receipt?.execution_id
    ) {
      return { kind: "conciliacao", found: false, retryAuthorized: false, execution: null };
    }
    return {
      kind: "conciliacao",
      found: true,
      retryAuthorized: false,
      execution: this.toExecution(stored),
    };
  }

  async sendInput(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
  ): Promise<GestaoEntradaAcao> {
    return this.input(accessToken, agentId, params, false);
  }
  async closeInput(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
  ): Promise<GestaoEntradaAcao> {
    return this.input(accessToken, agentId, params, true);
  }
  private async input(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
    close: boolean,
  ): Promise<GestaoEntradaAcao> {
    const method = close ? "agent.action.closeInput" : "agent.action.sendInput";
    const session = await this.requireAuthorized(accessToken, agentId, method);
    this.assertIoAuthorized(method, params);
    const executionId = this.requireExecutionId(params),
      stored = this.requireOwned(executionId, session, agentId, true);
    const messageId = this.requireMessageId(params),
      sequence = this.requireSequence(params);
    const payload = close ? "" : asString(params.data_base64);
    if (payload === null || Buffer.from(payload, "base64").toString("base64") !== payload)
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "Entrada inválida.");
    this.assertInputSize(payload);
    const hash = digest(JSON.stringify([sequence, close, payload]));
    const existing = stored.inputs.get(messageId);
    if (existing?.hash === hash && existing.accepted)
      return {
        kind: "entrada",
        executionId,
        messageId,
        sequence,
        closed: existing.closed,
        accepted: true,
      };
    if (
      existing ||
      stored.closed ||
      stored.busy ||
      sequence !== stored.nextInput ||
      stored.status !== "running"
    )
      throw new GestaoFailure(
        "GESTAO_VERSION_CONFLICT",
        409,
        randomUUID(),
        "Consulte a mensagem antes de prosseguir.",
      );
    const input = { messageId, sequence, accepted: false, closed: false, hash };
    stored.inputs.set(messageId, input);
    stored.busy = true;
    const { result, session: fresh } = await this.rpc(accessToken, agentId, method, {
      execution_id: stored.receipt?.execution_id,
      message_id: messageId,
      sequence,
      ...(close ? {} : { data_base64: payload }),
    });
    this.requireOwned(executionId, fresh, agentId, true);
    this.accept(stored, input, result);
    return {
      kind: "entrada",
      executionId,
      messageId,
      sequence,
      closed: input.closed,
      accepted: input.accepted,
    };
  }
  private accept(stored: StoredExecution, input: StoredInput, result: Record<string, unknown>) {
    if (
      result.execution_id !== stored.receipt?.execution_id ||
      result.message_id !== input.messageId ||
      result.sequence !== input.sequence ||
      result.next_input_sequence !== input.sequence + 1 ||
      !["accepted", "written", "closing", "closed"].includes(String(result.state))
    )
      throw unavailable();
    input.closed = result.stdin_state === "closed";
    input.accepted = true;
    if (stored.nextInput === input.sequence) {
      stored.nextInput++;
      stored.busy = false;
    }
    if (result.stdin_state !== "open") stored.closed = true;
  }
  async getInputStatus(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
  ): Promise<GestaoEstadoEntrada> {
    const method = "agent.action.getInputStatus";
    const session = await this.requireAuthorized(accessToken, agentId, method);
    this.assertIoAuthorized(method, params);
    const executionId = this.requireExecutionId(params),
      stored = this.requireOwned(executionId, session, agentId, true),
      messageId = this.requireMessageId(params);
    const input = stored.inputs.get(messageId);
    if (input) {
      const { result, session: fresh } = await this.rpc(accessToken, agentId, method, {
        execution_id: stored.receipt?.execution_id,
        message_id: messageId,
      });
      this.requireOwned(executionId, fresh, agentId, true);
      this.accept(stored, input, result);
    }
    return {
      kind: "estado_entrada",
      executionId,
      messageId,
      lastSequence: input?.sequence ?? null,
      closed: input?.closed === true,
      contentRecovered: false,
    };
  }

  async readIo(
    accessToken: string,
    agentId: string,
    params: Record<string, unknown>,
  ): Promise<GestaoSaidaAcao> {
    const session = await this.requireAuthorized(accessToken, agentId, "agent.action.readIo");
    this.assertIoAuthorized("agent.action.readIo", params);
    const stored = this.requireOwned(this.requireExecutionId(params), session, agentId, true);
    const after = this.requireSequence(params, "after_sequence");
    const maxBytes = asInt(params.max_bytes);
    if (maxBytes === null || maxBytes < GESTAO_F07_INPUT_BLOCK_BYTES) {
      throw new GestaoFailure(
        "GESTAO_LIMIT_EXCEEDED",
        413,
        randomUUID(),
        "Informe max_bytes dentro do teto da página.",
      );
    }
    if (maxBytes > GESTAO_F07_OUTPUT_PAGE_BYTES) {
      throw new GestaoFailure(
        "GESTAO_LIMIT_EXCEEDED",
        413,
        randomUUID(),
        "A leitura excede o teto de bytes da saída.",
      );
    }
    const gap = after !== stored.output.nextSequence;
    if (!gap && !stored.output.complete && !stored.output.expired) {
      const wait = z
        .int()
        .min(0)
        .max(20000)
        .parse(params.wait_ms ?? 0);
      const { result, session: fresh } = await this.rpc(
        accessToken,
        agentId,
        "agent.action.readIo",
        {
          execution_id: stored.receipt?.execution_id,
          after_sequence: after,
          max_bytes: maxBytes,
          wait_ms: wait,
        },
      );
      this.requireOwned(stored.executionId, fresh, agentId, true);
      if (
        result.execution_id !== stored.receipt?.execution_id ||
        !Array.isArray(result.events) ||
        after !== stored.output.nextSequence
      )
        throw unavailable();
      const output = { ...stored.output, offsets: { ...stored.output.offsets }, bytes: 0 };
      for (const event of result.events as unknown[]) {
        if (!isRecord(event) || event.sequence !== output.nextSequence + 1 || output.complete)
          throw unavailable();
        output.nextSequence++;
        if (event.type === "output") {
          const data = event.data_base64,
            stream = event.stream;
          if (
            (stream !== "stdout" && stream !== "stderr") ||
            typeof data !== "string" ||
            event.offset !== output.offsets[stream] ||
            Buffer.from(data, "base64").toString("base64") !== data
          )
            throw unavailable();
          const length = Buffer.byteLength(data, "base64");
          output.offsets[stream] += length;
          output.bytes += length;
          if (output.bytes > maxBytes) throw unavailable();
        } else if (event.type === "process_exited") output.ended = true;
        else if (event.type === "completed") {
          output.ended = true;
          output.complete = result.output_complete === true && event.output_complete !== false;
        } else throw unavailable();
      }
      if (output.nextSequence !== result.next_sequence) throw unavailable();
      Object.assign(stored.output, output);
    }
    const processEnded =
      stored.output.ended || stored.status === "completed" || stored.status === "cancelled";
    const captureComplete = !gap && stored.output.complete && !stored.output.expired;

    return {
      kind: "saida",
      executionId: stored.executionId,
      afterSequence: after,
      nextSequence: stored.output.nextSequence,
      complete: captureComplete && !gap,
      processEnded,
      captureComplete,
      expired: stored.output.expired,
      gap,
      bytes: Math.min(stored.output.bytes, maxBytes),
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
      this.requireNegotiated(accessToken, session.consumerId);
    }
    return this.dispatchAuthorized(session, accessToken, input.agentId, items);
  }

  private async dispatchAuthorized(
    session: GestaoAcoesSessao,
    accessToken: string,
    agentId: string,
    commands: readonly Record<string, unknown>[],
  ): Promise<GestaoComandoLote> {
    const items: GestaoComandoItem[] = [];
    for (const [index, command] of commands.entries()) {
      items[index] = await this.dispatchOne(session, accessToken, agentId, command);
    }
    return {
      kind: "comando_lote",
      agentId,
      httpStatus: 200,
      executionProven: items.every((item) => item.success),
      notificationAccepted: false,
      actionIoHomologation: this.hub.actionIoHomologation,
      apiVersion: this.negotiated.get(digest(accessToken))?.apiVersion ?? null,
      items,
    };
  }

  private async dispatchTransport(
    session: GestaoAcoesSessao,
    accessToken: string,
    agentId: string,
    commands: readonly Record<string, unknown>[],
  ): Promise<GestaoComandoLote> {
    const remote = await this.hub.sendCommand({
      accessToken,
      agentId,
      command: commands.length === 1 ? commands[0] : commands,
    });
    const mapped = this.remoteItems(remote, commands);
    return {
      kind: "comando_lote",
      agentId,
      httpStatus: 200,
      executionProven: mapped.every((item) => item.success),
      notificationAccepted: false,
      actionIoHomologation: this.hub.actionIoHomologation,
      apiVersion: this.negotiated.get(digest(accessToken))?.apiVersion ?? null,
      items: mapped,
    };
  }

  private async dispatchOne(
    session: GestaoAcoesSessao,
    accessToken: string,
    agentId: string,
    command: Record<string, unknown>,
  ): Promise<GestaoComandoItem> {
    const method = typeof command.method === "string" ? command.method : "";
    const id = jsonRpcId(command.id);
    const params = isRecord(command.params) ? command.params : {};
    if (command.id === null || command.id === undefined) {
      return this.itemError(
        id,
        method,
        "hub",
        "GESTAO_VALIDATION",
        null,
        "Notificações JSON-RPC não comprovam efeito.",
        false,
      );
    }
    const slice = stubSliceFor(method);
    if (slice) {
      return this.itemError(
        id,
        method,
        "hub",
        "GESTAO_UNAVAILABLE",
        slice,
        this.stubMessage(slice, method),
        slice === "I03",
      );
    }
    if (method === "rpc.discover") {
      this.negotiated.delete(digest(accessToken));
      const lote = await this.dispatchTransport(session, accessToken, agentId, [command]);
      const item = lote.items[0];
      if (item?.success) {
        const discovered = this.parseDiscover(item.result, session.grantedMethods, agentId);
        this.negotiated.set(digest(accessToken), {
          consumerId: session.consumerId,
          agentId,
          clientId: session.clientId,
          io: discovered.actionIoHomologation,
          apiVersion: discovered.apiVersion,
          methods: discovered.methods,
          negotiatedAtMs: this.now().getTime(),
        });
        return { ...item, result: discovered };
      }
      return (
        item ??
        this.itemError(
          id,
          method,
          "hub",
          "GESTAO_UNAVAILABLE",
          null,
          "Resposta ausente por item.",
          true,
        )
      );
    }
    if (!isAuthorizedRpc(method) || !session.grantedMethods.includes(method)) {
      return this.itemError(
        id,
        method,
        "hub",
        "GESTAO_FORBIDDEN",
        null,
        "Método não autorizado nesta sessão.",
        false,
      );
    }
    try {
      const result = await this.invokeAuthorized(accessToken, agentId, method, params);
      return {
        id,
        method,
        success: true,
        origem: "adaptador",
        error: null,
        result,
      };
    } catch (error) {
      if (error instanceof GestaoFailure) {
        return this.itemError(
          id,
          method,
          "adaptador",
          error.code,
          null,
          error.message,
          error.code === "GESTAO_UNAVAILABLE",
        );
      }
      throw error;
    }
  }

  private async invokeAuthorized(
    accessToken: string,
    agentId: string,
    method: GestaoF07AuthorizedRpc,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case "agent.action.run":
        return this.run(accessToken, agentId, params);
      case "agent.action.validateRun":
        return this.validateRun(accessToken, agentId, params);
      case "agent.action.cancel":
        return this.cancel(accessToken, agentId, this.requireExecutionId(params));
      case "agent.action.getExecution":
        return this.getExecution(accessToken, agentId, this.requireExecutionId(params));
      case "agent.action.sendInput":
        return this.sendInput(accessToken, agentId, params);
      case "agent.action.closeInput":
        return this.closeInput(accessToken, agentId, params);
      case "agent.action.getInputStatus":
        return this.getInputStatus(accessToken, agentId, params);
      case "agent.action.readIo":
        return this.readIo(accessToken, agentId, params);
      case "agent.action.listAvailable":
        return this.listAvailable(accessToken, agentId, params);
      case "agent.action.findExecution":
        return this.findExecution(accessToken, agentId, params);
      default: {
        const neverMethod: never = method;
        return neverMethod;
      }
    }
  }

  private async requireAuthorized(
    accessToken: string,
    agentId: string,
    method: GestaoF07AuthorizedRpc,
  ): Promise<GestaoAcoesSessao> {
    const session = await this.requireSession(accessToken);
    this.assertAgentId(agentId);
    const live = this.requireNegotiated(accessToken, session.consumerId);
    if (live.agentId !== agentId || live.clientId !== session.clientId)
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Sessão vinculada a outra instalação.",
      );
    if (!live.methods.includes(method)) throw unavailable();
    if (!session.grantedMethods.includes(method)) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Método não autorizado nesta sessão.",
      );
    }
    return session;
  }

  private requireNegotiated(accessToken: string, consumerId: string): NegotiatedSession {
    const live = this.negotiated.get(digest(accessToken));
    if (live?.consumerId !== consumerId) {
      throw new GestaoFailure(
        "GESTAO_CONTRACT_VERSION_MISSING",
        409,
        randomUUID(),
        "Negocie rpc.discover nesta sessão viva antes do comando.",
      );
    }
    if (this.now().getTime() - live.negotiatedAtMs > GESTAO_F07_LONG_WAIT_MS) {
      this.negotiated.delete(digest(accessToken));
      throw new GestaoFailure(
        "GESTAO_CONTRACT_VERSION_MISSING",
        409,
        randomUUID(),
        "Revalide a sessão após espera longa. rpc.discover novamente.",
      );
    }
    return live;
  }

  private assertIoAuthorized(method: string, params: unknown): void {
    if (!requiresActionIo(method, params)) {
      return;
    }
    if (!this.hub.actionIoHomologation) {
      throw new GestaoFailure(
        "GESTAO_UNAVAILABLE",
        503,
        randomUUID(),
        "I/O interativa e catálogo exigem homologação autorizada. ENABLE_ACTION_IO_HOMOLOGATION permanece off.",
      );
    }
  }

  private assertGrantedAction(session: GestaoAcoesSessao, actionId: string): void {
    if (!session.grantedActionIds.includes(actionId)) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "A ação publicada não está concedida a este consumidor.",
      );
    }
  }

  private requireOwned(
    executionId: string,
    session: GestaoAcoesSessao,
    agentId: string,
    io = false,
  ): StoredExecution {
    const stored = this.executions.get(executionId);
    if (stored === undefined) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "A execução não pertence a este consumidor.",
      );
    }
    if (
      stored.consumerId !== session.consumerId ||
      stored.agentId !== agentId ||
      stored.clientId !== session.clientId ||
      !session.grantedActionIds.includes(stored.actionId) ||
      (io && (!stored.io || !stored.executionProven))
    ) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "A execução não pertence a este consumidor.",
      );
    }
    return stored;
  }

  private async forwardIfReachable(
    accessToken: string,
    agentId: string,
    command: Record<string, unknown>,
  ): Promise<GestaoHubCommandResult | null> {
    try {
      return await this.hub.sendCommand({ accessToken, agentId, command });
    } catch {
      return null;
    }
  }

  private parseDiscover(
    result: unknown,
    granted: readonly GestaoF07AuthorizedRpc[],
    agentId: string,
  ): GestaoCapacidadeSessao {
    const record = isRecord(result) ? result : {};
    const advertised = this.advertisedMethods(record);
    const io =
      this.hub.actionIoHomologation &&
      isRecord(record.agentActions) &&
      isRecord(record.agentActions.io) &&
      record.agentActions.io.version === 1;
    const versioned =
      io && isRecord(record.agentActions) && record.agentActions.catalogVersion === 1;
    const methods: ("rpc.discover" | GestaoF07AuthorizedRpc)[] = ["rpc.discover"];
    for (const method of GESTAO_F07_AUTHORIZED_RPC) {
      if (granted.includes(method) && advertised.includes(method)) {
        if ((ioSet.has(method) && !io) || (method === "agent.action.listAvailable" && !versioned)) {
          continue;
        }
        methods.push(method);
      }
    }
    const apiVersion =
      typeof record.api_version === "string"
        ? record.api_version
        : typeof record.apiVersion === "string"
          ? record.apiVersion
          : "2.11.2";
    const bilateralCatalog = versioned && methods.includes("agent.action.listAvailable");
    return {
      kind: "descoberta",
      origem: "agente",
      agentId,
      apiVersion,
      methods,
      actionIoHomologation: io,
      catalogVersion: bilateralCatalog ? 1 : null,
      bilateralCatalog,
    };
  }

  private advertisedMethods(record: Record<string, unknown>): readonly string[] {
    const methods = record.methods;
    if (!Array.isArray(methods)) {
      return [];
    }
    return methods.flatMap((item) =>
      typeof item === "string"
        ? [item]
        : isRecord(item) && typeof item.name === "string"
          ? [item.name]
          : [],
    );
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
    if (remote.httpStatus === 202) {
      return sent.map((command) =>
        this.itemError(
          jsonRpcId(command.id),
          typeof command.method === "string" ? command.method : "",
          "hub",
          "GESTAO_OUTCOME_UNKNOWN",
          null,
          "HTTP 202 de transporte não comprova execução.",
          true,
        ),
      );
    }
    if (remote.httpStatus === 404) {
      return sent.map((command) =>
        this.itemError(
          jsonRpcId(command.id),
          typeof command.method === "string" ? command.method : "",
          "hub",
          "GESTAO_UNAVAILABLE",
          null,
          "O hub não reconhece o agente nesta instância.",
          true,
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
          true,
        ),
      );
    }
    const rpcItems = this.extractRpcItems(remote.envelope, sent);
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
          true,
        );
      }
      return {
        id,
        method,
        success: true,
        origem: "agente",
        error: null,
        result: rpc.result,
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

  private result(remote: GestaoHubCommandResult | null, agentId: string, id: string) {
    if (
      remote?.httpStatus !== 200 ||
      !remote.agentReachable ||
      !remote.hubAvailable ||
      !isRecord(remote.envelope) ||
      remote.envelope.agentId !== agentId
    )
      return null;
    const response = remote.envelope.response;
    if (!isRecord(response) || response.type !== "single" || response.success !== true) return null;
    const item = response.item;
    if (
      !isRecord(item) ||
      item.id !== id ||
      item.success !== true ||
      item.error !== undefined ||
      !isRecord(item.result)
    )
      return null;
    return item.result;
  }
  private async rpc(
    accessToken: string,
    agentId: string,
    method: GestaoF07AuthorizedRpc,
    params: Record<string, unknown>,
  ) {
    const id = randomUUID();
    const before = this.requireNegotiated(
      accessToken,
      (await this.requireSession(accessToken)).consumerId,
    );
    const remote = await this.forwardIfReachable(accessToken, agentId, {
      jsonrpc: "2.0",
      id,
      method,
      params,
    });
    const session = await this.requireAuthorized(accessToken, agentId, method);
    const result = this.result(remote, agentId, id);
    if (!result || this.requireNegotiated(accessToken, session.consumerId) !== before)
      throw unavailable();
    return { result, session };
  }
  private toExecution(stored: StoredExecution): GestaoExecucaoAcao {
    return {
      kind: "execucao",
      executionId: stored.executionId,
      actionId: stored.actionId,
      consumerId: stored.consumerId,
      clientId: stored.clientId,
      agentId: stored.agentId,
      intentKey: stored.intentKey,
      status: stored.status,
      cancelRequested: stored.cancelRequested,
      cancelConfirmed: stored.cancelConfirmed,
      executionProven: stored.executionProven,
      receipt: stored.receipt,
    };
  }

  private asCommandList(command: unknown): Record<string, unknown>[] {
    if (Array.isArray(command)) {
      if (command.length < 1 || command.length > GESTAO_F07_MAX_COMMANDS) {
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
    origem: "hub" | "agente" | "adaptador",
    code: string,
    slice: GestaoF07StubSlice | "F07" | null,
    message: string,
    pending: boolean,
  ): GestaoComandoItem {
    return {
      id,
      method,
      success: false,
      origem,
      error: { code, slice, message, pending },
      result: null,
    };
  }

  private stubMessage(slice: GestaoF07StubSlice, method: string): string {
    if (slice === "F04") {
      return `${method} pertence a F04. F07 reutiliza só rpc.discover como descoberta.`;
    }
    if (slice === "F08") {
      return `${method} pertence a F08 e não está habilitado nesta fatia.`;
    }
    return `${method} fecha H066 somente em I03.`;
  }

  private intentScope(
    session: GestaoAcoesSessao,
    agentId: string,
    actionId: string,
    intentKey: string,
  ): string {
    return JSON.stringify([session.consumerId, session.clientId, agentId, actionId, intentKey]);
  }

  private requireActionId(params: Record<string, unknown>): string {
    const actionId = asString(params.action_id);
    if (!actionId) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "action_id é obrigatório.");
    }
    return actionId;
  }

  private requireIntentKey(params: Record<string, unknown>): string {
    const key = asString(params.idempotency_key);
    if (!key || key.length > 128) {
      throw new GestaoFailure(
        "GESTAO_VALIDATION",
        400,
        randomUUID(),
        "idempotency_key é obrigatória e limitada.",
      );
    }
    return key;
  }

  private requireExecutionId(params: Record<string, unknown>): string {
    const executionId = asString(params.execution_id);
    if (!executionId || !uuidRe.test(executionId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "execution_id inválido.");
    }
    return executionId;
  }

  private requireMessageId(params: Record<string, unknown>): string {
    const messageId = asString(params.message_id);
    if (!messageId) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "message_id é obrigatório.");
    }
    return messageId;
  }

  private requireSequence(params: Record<string, unknown>, field = "sequence"): number {
    const sequence = asInt(params[field]);
    if (sequence === null || sequence < 0) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), `${field} inválido.`);
    }
    return sequence;
  }

  private assertInputSize(payload: string): void {
    const bytes = Buffer.byteLength(payload, "base64");
    if (bytes > GESTAO_F07_INPUT_BLOCK_BYTES) {
      throw new GestaoFailure(
        "GESTAO_LIMIT_EXCEEDED",
        413,
        randomUUID(),
        "O bloco de entrada excede 64 KiB.",
      );
    }
  }

  private assertAgentId(agentId: string): void {
    if (!uuidRe.test(agentId)) {
      throw new GestaoFailure("GESTAO_VALIDATION", 400, randomUUID(), "agentId inválido.");
    }
  }
}
