import { queryTransportContext } from "../../application/persona-v2/query-transport-context.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import {
  describeInput,
  readOnlyInput,
  extraColumnFields,
  normalizedFields,
  parseDescription,
} from "./query-extensions.js";
import { PublishedReadStructureMismatch } from "../../domain/ports/plug-server-gateway.port.js";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { SqlOperationTransportPort } from "../../domain/ports/sql-operation-transport.port.js";
import { parseFullClientPolicy } from "./full-policy.js";
import { DomainError } from "../../domain/errors/domain-error.js";
import { safeErrorDetails } from "../../domain/errors/safe-error-details.js";
import { ERROR_CODES } from "../../domain/errors/error-codes.js";
import type { LoggerPort } from "../../domain/ports/logger.port.js";
import type {
  AgentAccessStatus,
  ClientTokenPolicy,
  PlugHubTokens,
  PlugServerGatewayPort,
  PublishedReadEnvelope,
  RequestAgentAccessResult,
  SqlExecuteResult,
  SqlQueryDescription,
  SqlColumnMetadata,
} from "../../domain/ports/plug-server-gateway.port.js";
import {
  mapPlugServerFailure,
  mapPlugServerAbort,
  mapPlugServerNetworkError,
  isAbortError,
  parseRetryAfterMs,
} from "./map-plug-error.js";
import {
  clampAgentTimeoutMs,
  createHubHttpAgents,
  createPooledFetch,
  hubBridgeWaitMs,
  hubHttpAbortMs,
  HubResponseError,
  HubTransportError,
} from "./hub-http.js";

export interface PlugServerHttpClients {
  readonly sql: typeof fetch;
  readonly auth: typeof fetch;
}

const defaultHubHttpClients = (): PlugServerHttpClients => {
  const agents = createHubHttpAgents();
  return {
    sql: createPooledFetch(agents.sql),
    auth: createPooledFetch(agents.auth),
  };
};

type HubHttpPool = "auth" | "sql";

const routeStage = (path: string): string => {
  if (path === "/api/v1/client-auth/login") return "login";
  if (path === "/api/v1/client-auth/refresh") return "refresh";
  if (path === "/api/v1/client-auth/logout") return "logout";
  if (path === "/api/v1/client-auth/me") return "getClientProfile";
  if (path === "/api/v1/client/me/agents") return "requestAgentAccess";
  if (path.startsWith("/api/v1/client/me/agent-access-requests?")) return "getAgentAccessRequests";
  if (/^\/api\/v1\/client\/me\/agents\/[^/]+\/client-token$/.test(path)) return "updateClientToken";
  if (/^\/api\/v1\/client\/me\/agents\/[^/]+$/.test(path)) return "getAgentAccessStatus";
  return "rpc";
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const invalidHubResponse = (stage: string): DomainError =>
  new DomainError({
    code: ERROR_CODES.PLUG_SERVER_ERROR,
    message: "O plug-server devolveu uma resposta inválida ou incompleta.",
    hint: "Informe o supportId ao responsável. Não reconecte, altere o SQL ou repita a operação automaticamente.",
    source: "plug_server_http",
    stage,
    retryable: false,
    details: { transportReason: "invalid_response" },
  });

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export class PlugServerRestAdapter implements PlugServerGatewayPort, SqlOperationTransportPort {
  private readonly sqlFetch: typeof fetch;
  private readonly authFetch: typeof fetch;

  constructor(
    private readonly baseUrl: string,
    private readonly logger: LoggerPort,
    fetchOrClients: typeof fetch | PlugServerHttpClients = defaultHubHttpClients(),
    private readonly httpTimeoutMs = 35_000,
  ) {
    if (typeof fetchOrClients === "function") {
      this.sqlFetch = fetchOrClients;
      this.authFetch = fetchOrClients;
    } else {
      this.sqlFetch = fetchOrClients.sql;
      this.authFetch = fetchOrClients.auth;
    }
  }

  async login(email: string, password: string): Promise<PlugHubTokens> {
    return this.postTokens("/api/v1/client-auth/login", { email, password });
  }

  async refresh(refreshToken: string): Promise<PlugHubTokens> {
    return this.postTokens("/api/v1/client-auth/refresh", { refreshToken });
  }

  async logoutClient(refreshToken: string): Promise<boolean> {
    try {
      await this.request(null, "POST", "/api/v1/client-auth/logout", { refreshToken });
      return true;
    } catch {
      return false;
    }
  }

  async getClientProfile(accessToken: string): Promise<{ clientId: string; active: boolean }> {
    const json = await this.request(accessToken, "GET", "/api/v1/client-auth/me");
    const root = asRecord(asRecord(json)?.data) ?? asRecord(json);
    const client = asRecord(root?.client);
    if (!client || typeof client.id !== "string" || !client.id) {
      throw new DomainError({
        code: ERROR_CODES.PLUG_SERVER_ERROR,
        message: "Perfil Client incompatível.",
        stage: "getClientProfile",
        hint: "Verifique o contrato GET /api/v1/client-auth/me do hub.",
        source: "plug_server_http",
      });
    }
    return { clientId: client.id, active: client.status === "active" };
  }

  async requestAgentAccess(
    accessToken: string,
    agentId: string,
  ): Promise<RequestAgentAccessResult> {
    const json = await this.request(accessToken, "POST", "/api/v1/client/me/agents", {
      agentIds: [agentId],
    });
    const data = asRecord(json)?.data ?? json;
    const rec = asRecord(data) ?? {};
    return {
      requested: asStringArray(rec.requested),
      alreadyApproved: asStringArray(rec.alreadyApproved),
      newRequests: asStringArray(rec.newRequests),
    };
  }

  async getAgentAccessStatus(accessToken: string, agentId: string): Promise<AgentAccessStatus> {
    try {
      const json = await this.request(accessToken, "GET", `/api/v1/client/me/agents/${agentId}`);
      const root = asRecord(asRecord(json)?.data) ?? asRecord(json) ?? {};
      const rec = asRecord(root.agent) ?? root;
      if (
        rec.agentId !== agentId ||
        typeof rec.hasClientToken !== "boolean" ||
        typeof rec.isHubConnected !== "boolean"
      ) {
        throw invalidHubResponse("getAgentAccessStatus");
      }
      const caps = asRecord(rec.sqlOperations);
      const local = rec.capabilityScope === undefined || rec.capabilityScope === "local";
      return {
        agentId,
        state: "approved",
        sqlReadOnly: local && rec.sqlReadOnly === 1 ? 1 : null,
        sqlDescribeQuery: local && rec.sqlDescribeQuery === 1 ? 1 : null,
        sourceIdentity: rec.sourceIdentity === 1 ? 1 : null,
        sourceSchema: rec.sourceSchema === 1 ? 1 : null,
        sourceConstraints: rec.sourceConstraints === 1 ? 1 : null,
        hasClientToken: rec.hasClientToken === true,
        isHubConnected: typeof rec.isHubConnected === "boolean" ? rec.isHubConnected : null,
        sqlOperations:
          caps?.version === 1 &&
          [caps.maxSteps, caps.maxAffectedRows, caps.timeoutMs].every(
            (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0,
          )
            ? {
                version: 1,
                ...(caps.protectedBatch === 1 ? { protectedBatch: 1 as const } : {}),
                ...(caps.structureGuard === 1 ? { structureGuard: 1 as const } : {}),
                maxSteps: Math.min(caps.maxSteps as number, 32),
                maxAffectedRows: Math.min(caps.maxAffectedRows as number, 100000),
                timeoutMs: Math.min(caps.timeoutMs as number, 300000),
              }
            : null,
      };
    } catch (error) {
      if (!(error instanceof DomainError && error.code === ERROR_CODES.AGENT_ACCESS_DENIED)) {
        throw error;
      }
      return {
        agentId,
        state: await this.resolveDeniedAccessState(accessToken, agentId),
        hasClientToken: false,
        isHubConnected: null,
      };
    }
  }

  /** Single HTTP dispatch. Never uses query pagination, session refresh or automatic replay. */
  async describeSource(input: {
    accessToken: string;
    agentId: string;
    clientToken: string;
    database: string;
  }): Promise<unknown> {
    const body = await this.request(
      input.accessToken,
      "POST",
      "/api/v1/agents/commands",
      {
        agentId: input.agentId,
        timeoutMs: 20000,
        command: {
          jsonrpc: "2.0",
          id: randomUUID(),
          method: "sql.describeSource",
          params: { contractVersion: 1, database: input.database, client_token: input.clientToken },
        },
      },
      25000,
      "auth",
    );
    return unwrapRpcResult(body);
  }

  async describeSchema(
    input: Parameters<NonNullable<PlugServerGatewayPort["describeSchema"]>>[0],
  ): Promise<unknown> {
    const body = await this.request(
      input.accessToken,
      "POST",
      "/api/v1/agents/commands",
      {
        agentId: input.agentId,
        timeoutMs: 35000,
        command: {
          jsonrpc: "2.0",
          id: randomUUID(),
          method: "sql.describeSchema",
          params: {
            contractVersion: 1,
            database: input.database,
            client_token: input.clientToken,
            expectedSource: input.expectedSource,
            ...input.inspection,
          },
        },
      },
      40000,
      "auth",
    );
    return unwrapRpcResult(body);
  }

  /** Single HTTP dispatch. Never uses query pagination, session refresh or automatic replay. */
  async operationRpc(
    input: Parameters<SqlOperationTransportPort["operationRpc"]>[0],
  ): Promise<unknown> {
    const batch = input.method === "sql.bulkInsert" || input.method === "sql.executeBatch";
    const dispatch = batch || input.method === "sql.operation.execute";
    if (
      dispatch !== Boolean(input.command) ||
      (batch && !input.expectedSource) ||
      (input.method === "sql.bulkInsert" && input.command?.steps.some((s) => s.effect !== "insert"))
    )
      throw new Error("Envelope de operação incompatível.");
    const timeout = input.command?.timeoutMs ?? 15000;
    let body: unknown;
    try {
      body = await this.request(
        input.accessToken,
        "POST",
        "/api/v1/agents/commands",
        {
          agentId: input.agentId,
          timeoutMs: timeout + 5000,
          command: {
            jsonrpc: "2.0",
            id: randomUUID(),
            method: input.method,
            params: {
              ...(input.command ?? input.reference),
              ...(batch ? { protectedOperation: 1 } : {}),
              contractVersion: 1,
              sourcePhysicalId: input.sourcePhysicalId,
              ...(input.expectedSource ? { expectedSource: input.expectedSource } : {}),
              client_token: input.clientToken,
            },
          },
        },
        timeout + 10000,
        "sql",
      );
    } catch (error) {
      const diagnostics = safeErrorDetails(
        error instanceof DomainError ? error.details : undefined,
      );
      throw new DomainError({
        code: error instanceof DomainError ? error.code : ERROR_CODES.PLUG_SERVER_ERROR,
        message: "Transporte da operação indisponível ou recusado.",
        hint: "Não reenvie o lançamento. Consulte o estado pelo mesmo operationId/fingerprint e faça conciliação quando necessário.",
        source: error instanceof DomainError ? error.source : "plug_server_http",
        stage: error instanceof DomainError ? (error.stage ?? input.method) : input.method,
        retryable: false,
        details: {
          ...diagnostics,
          outcome_unknown: dispatch,
        },
      });
    }
    return unwrapRpcResult(body);
  }

  async putClientToken(
    accessToken: string,
    agentId: string,
    clientToken: string | null,
  ): Promise<void> {
    await this.request(accessToken, "PUT", `/api/v1/client/me/agents/${agentId}/client-token`, {
      clientToken,
    });
  }

  async getClientTokenPolicy(input: {
    accessToken: string;
    agentId: string;
    clientToken: string;
  }): Promise<ClientTokenPolicy> {
    const json = await this.request(
      input.accessToken,
      "POST",
      "/api/v1/agents/commands",
      {
        agentId: input.agentId,
        timeoutMs: 15_000,
        command: {
          jsonrpc: "2.0",
          method: "client_token.getPolicy",
          id: randomUUID(),
          params: { client_token: input.clientToken },
        },
      },
      hubHttpAbortMs(this.httpTimeoutMs, hubBridgeWaitMs(15_000)),
      "auth",
    );
    const result = unwrapRpcResult(json);
    const fullPolicy = parseFullClientPolicy(result);
    return {
      allTables: result.allTables === true || result.all_tables === true,
      tables: asStringArray(result.tables ?? result.allowedTables ?? result.allowed_tables),
      ...(fullPolicy ? { fullPolicy } : {}),
    };
  }

  async cancelSql(
    input: Parameters<NonNullable<PlugServerGatewayPort["cancelSql"]>>[0],
  ): Promise<boolean> {
    const rpc = async (method: "rpc.discover" | "sql.cancel", params: Record<string, unknown>) => {
      const id = randomUUID();
      const body = asRecord(
        await this.request(
          input.accessToken,
          "POST",
          "/api/v1/agents/commands",
          {
            agentId: input.agentId,
            timeoutMs: 5000,
            command: { jsonrpc: "2.0", method, id, params },
          },
          7000,
          "auth",
        ),
      );
      const envelope = asRecord(body?.response),
        item = asRecord(envelope?.item);
      if (
        body?.mode !== "bridge" ||
        body.agentId !== input.agentId ||
        envelope?.type !== "single" ||
        envelope.success !== true ||
        item?.id !== id ||
        item.success !== true ||
        item.error !== undefined
      )
        throw invalidHubResponse(method);
      return asRecord(item.result);
    };
    const discovery = await rpc("rpc.discover", {});
    if (
      !Array.isArray(discovery?.methods) ||
      !discovery.methods.some((entry: unknown) => asRecord(entry)?.name === "sql.cancel")
    )
      throw invalidHubResponse("sql.cancel");
    await input.beforeSend();
    const response = await rpc("sql.cancel", {
      request_id: input.requestId,
      client_token: input.clientToken,
    });
    return response?.cancelled === true && response.request_id === input.requestId;
  }

  private async requireQueryExtension(
    input: Parameters<PlugServerGatewayPort["executeSql"]>[0],
    capability: "sqlDescribeQuery" | "sqlReadOnly",
  ): Promise<void> {
    const access = await this.getAgentAccessStatus(input.accessToken, input.agentId);
    if (
      access.state !== "approved" ||
      access.isHubConnected !== true ||
      access[capability] !== 1 ||
      (input.expectedSource && access.sourceIdentity !== 1) ||
      (input.expectedStructure && access.sourceSchema !== 1) ||
      (input.expectedStructure?.resources.some((entry) => entry.constraints) &&
        access.sourceConstraints !== 1)
    )
      throw new PersonaV2Error(
        "CAPABILITY_UNAVAILABLE",
        "Extensão SQL ou prova exigida indisponível para esta fonte.",
      );
  }

  async describeQuery(
    input: Parameters<NonNullable<PlugServerGatewayPort["describeQuery"]>>[0],
  ): Promise<SqlQueryDescription> {
    const parsed = describeInput.safeParse(input);
    if (!parsed.success)
      throw new PersonaV2Error("INCOMPLETE_INPUT", "Pedido de descrição inválido.");
    const { accessToken, agentId, clientToken, ...query } = parsed.data;
    await this.requireQueryExtension(parsed.data, "sqlDescribeQuery");
    const body = await this.request(
      accessToken,
      "POST",
      "/api/v1/agents/commands",
      {
        agentId,
        timeoutMs: 35000,
        command: {
          jsonrpc: "2.0",
          id: randomUUID(),
          method: "sql.describeQuery",
          params: { contractVersion: 1, ...query, client_token: clientToken },
        },
      },
      40000,
      "sql",
    );
    const result = parseDescription(unwrapRpcResult(body));
    if (!result) throw invalidHubResponse("sql.describeQuery");
    return result;
  }

  async executeSql(
    input: Parameters<PlugServerGatewayPort["executeSql"]>[0],
  ): Promise<SqlExecuteResult> {
    if ("readOnly" in input || "read_only" in input)
      throw new PersonaV2Error("INCOMPLETE_INPUT", "Opção de leitura fora do contrato.");
    if (input.options && ("readOnly" in input.options || "read_only" in input.options)) {
      const parsed = readOnlyInput.safeParse(input);
      if (!parsed.success)
        throw new PersonaV2Error("INCOMPLETE_INPUT", "Pedido de leitura protegida inválido.");
      input = parsed.data;
      await this.requireQueryExtension(input, "sqlReadOnly");
    }
    const paginar = Boolean(input.options?.page && input.options.pageSize);
    const agentTimeoutMs = clampAgentTimeoutMs(input.options?.timeoutMs);
    const bridgeWaitMs = hubBridgeWaitMs(agentTimeoutMs);
    const options: Record<string, unknown> = {
      max_rows: input.options?.maxRows,
      ...(input.options?.readOnly === true ? { read_only: true } : {}),
    };
    if (!paginar) {
      options.execution_mode = "preserve";
    }
    if (agentTimeoutMs != null) {
      options.timeout_ms = agentTimeoutMs;
    }
    if (paginar) {
      options.page = input.options?.page;
      options.page_size = input.options?.pageSize;
    }
    const json = await this.request(
      input.accessToken,
      "POST",
      "/api/v1/agents/commands",
      {
        agentId: input.agentId,
        timeoutMs: bridgeWaitMs,
        ...(input.options?.requestServerTimings ? { requestServerTimings: true } : {}),
        command: {
          jsonrpc: "2.0",
          method: "sql.execute",
          id: input.queryRequestId ?? randomUUID(),
          params: {
            sql: input.sql,
            ...(input.expectedSource ? { expectedSource: input.expectedSource } : {}),
            ...(input.expectedStructure ? { expectedStructure: input.expectedStructure } : {}),
            ...(input.database ? { database: input.database } : {}),
            params: input.params,
            client_token: input.clientToken,
            options,
          },
        },
      },
      hubHttpAbortMs(this.httpTimeoutMs, bridgeWaitMs),
      "sql",
    );
    const result = unwrapRpcResult(json);
    if (
      input.options?.readOnly &&
      (result.multi_result === true || "result_sets" in result || "items" in result)
    )
      throw invalidHubResponse("sql.execute");
    if (!Array.isArray(result.rows) && !Array.isArray(result.data)) {
      throw invalidHubResponse("sql.execute");
    }
    return normalizeSqlResult(json);
  }

  async executePublishedReads(input: PublishedReadEnvelope): Promise<SqlExecuteResult[]> {
    const { agentId, database, clientToken, expectedSource, timeoutMs, reads } = input;
    if (
      !expectedSource ||
      "options" in input ||
      "readOnly" in input ||
      "read_only" in input ||
      !database ||
      reads.length < 2 ||
      reads.length > 4 ||
      reads.some((read) => "options" in read || "readOnly" in read || "read_only" in read) ||
      timeoutMs < 1 ||
      timeoutMs > 60000
    )
      throw invalidHubResponse("sql.execute");
    const command = reads.map(({ sql, params, expectedStructure, maxRows }) => ({
      id: randomUUID(),
      jsonrpc: "2.0",
      method: "sql.execute",
      params: {
        sql,
        params,
        database,
        client_token: clientToken,
        expectedSource,
        ...(expectedStructure ? { expectedStructure } : {}),
        options: { max_rows: maxRows, timeout_ms: timeoutMs, execution_mode: "preserve" },
      },
    }));
    const bridge = hubBridgeWaitMs(timeoutMs);
    const root = asRecord(
      await this.request(
        input.accessToken,
        "POST",
        "/api/v1/agents/commands",
        { agentId, command, timeoutMs: bridge },
        hubHttpAbortMs(this.httpTimeoutMs, bridge),
        "sql",
      ),
    );
    const batch = asRecord(root?.response);
    if (
      root?.mode !== "bridge" ||
      root.agentId !== agentId ||
      !root.requestId ||
      batch?.type !== "batch" ||
      !Array.isArray(batch.items) ||
      batch.items.length !== command.length
    )
      throw invalidHubResponse("sql.execute");
    const items = batch.items.map(asRecord);
    const ordered = command.map(({ id }) => {
      const matches = items.filter((i) => i?.id === id);
      const item = matches[0];
      if (matches.length !== 1 || !item || (item.jsonrpc !== undefined && item.jsonrpc !== "2.0"))
        throw invalidHubResponse("sql.execute");
      return item;
    });
    const failures = ordered.map((item) => asRecord(asRecord(item.error)?.data)?.failure_code);
    if (failures.includes("SOURCE_IDENTITY_MISMATCH"))
      throw new DomainError({
        code: ERROR_CODES.CREDENTIAL_STALE,
        message: "Identidade da fonte recusada na leitura agrupada.",
        hint: "Confira a identidade antes de outra consulta.",
        source: "client_token_rpc",
        stage: "sql.execute",
        retryable: false,
        details: { failureCode: "SOURCE_IDENTITY_MISMATCH" },
      });
    const changed = failures.flatMap((code, i) =>
      code === "SOURCE_STRUCTURE_MISMATCH" ? [i] : [],
    );
    if (changed.length) throw new PublishedReadStructureMismatch(changed);
    if (
      batch.success !== true ||
      batch.error !== undefined ||
      root.error !== undefined ||
      root.success === false
    )
      throw invalidHubResponse("sql.execute");
    return ordered.map((item) => {
      if (item.success !== true || item.error !== undefined || !asRecord(item.result))
        throw invalidHubResponse("sql.execute");
      const result = normalizeSqlResult(item);
      if (result.pagination) throw invalidHubResponse("sql.execute");
      return result;
    });
  }

  private async resolveDeniedAccessState(
    accessToken: string,
    agentId: string,
  ): Promise<AgentAccessStatus["state"]> {
    try {
      const json = await this.request(
        accessToken,
        "GET",
        `/api/v1/client/me/agent-access-requests?search=${encodeURIComponent(agentId)}&pageSize=20`,
      );
      const rec = asRecord(json) ?? {};
      const nested = asRecord(rec.data);
      const raw = Array.isArray(rec.requests)
        ? rec.requests
        : Array.isArray(nested?.requests)
          ? nested.requests
          : [];
      const match = raw.map((item) => asRecord(item)).find((item) => item?.agentId === agentId);
      const status = typeof match?.status === "string" ? match.status : undefined;
      if (
        status === "pending" ||
        status === "rejected" ||
        status === "revoked" ||
        status === "expired"
      ) {
        return status;
      }
      // Historical approval cannot override the live access denial.
      return "unknown";
    } catch {
      return "unknown";
    }
  }

  private async postTokens(path: string, body: Record<string, string>): Promise<PlugHubTokens> {
    const json = await this.request(null, "POST", path, body);
    const rec = asRecord(json) ?? {};
    const data = asRecord(rec.data) ?? rec;
    const accessToken =
      (typeof data.accessToken === "string" && data.accessToken) ||
      (typeof data.token === "string" && data.token) ||
      "";
    const refreshToken = typeof data.refreshToken === "string" ? data.refreshToken : "";
    if (!accessToken) {
      throw invalidHubResponse(routeStage(path));
    }
    return { accessToken, refreshToken };
  }

  private async request(
    accessToken: string | null,
    method: string,
    path: string,
    body?: unknown,
    abortMs = this.httpTimeoutMs,
    pool: HubHttpPool = "auth",
  ): Promise<unknown> {
    const command = asRecord(asRecord(body)?.command);
    const commandMethod = command?.method;
    const protectedQuery =
      commandMethod === "sql.describeQuery" ||
      (commandMethod === "sql.execute" &&
        asRecord(asRecord(command?.params)?.options)?.read_only === true);
    const stage =
      commandMethod === "client_token.getPolicy"
        ? "getPolicy"
        : commandMethod === "sql.execute" ||
            commandMethod === "sql.describeQuery" ||
            commandMethod === "sql.describeSchema" ||
            commandMethod === "sql.describeSource" ||
            commandMethod === "sql.bulkInsert" ||
            commandMethod === "sql.executeBatch" ||
            commandMethod === "sql.operation.execute" ||
            commandMethod === "sql.operation.get" ||
            commandMethod === "sql.operation.cancel"
          ? commandMethod
          : routeStage(path);
    let response: Response;
    try {
      const fetchImpl = pool === "sql" ? this.sqlFetch : this.authFetch;
      response = await fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          accept: "application/json",
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: queryTransportContext.getStore()
          ? AbortSignal.any([
              AbortSignal.timeout(abortMs),
              queryTransportContext.getStore()!.signal,
            ])
          : AbortSignal.timeout(abortMs),
      });
    } catch (error) {
      if (error instanceof HubTransportError) {
        throw new DomainError({
          code: "PLUG_SERVER_ERROR",
          source: "plug_server_http",
          stage: `${stage}.${error.phase}`,
          category: `transport_${error.reason}`,
          details: { transportReason: error.reason, ...safeErrorDetails({ errno: error.errno }) },
          message: "Comunicação com o hub não concluída.",
          hint: "Consulte o supportId. Não peça reconexão nem repita automaticamente; uma chamada enviada pode continuar no agente.",
          retryable: false,
        });
      }
      if (error instanceof HubResponseError) {
        throw invalidHubResponse(stage);
      }
      if (isAbortError(error)) {
        throw mapPlugServerAbort(stage);
      }
      throw mapPlugServerNetworkError(error, stage);
    }

    let json: unknown;
    try {
      json = [204, 205].includes(response.status) ? {} : await response.json();
    } catch {
      // Preserve HTTP status on failures (e.g. a proxy's HTML 503), not its body.
      if (response.ok) throw invalidHubResponse(stage);
      json = {};
    }
    const retryAfterMs = parseRetryAfterMs(
      response.headers.get("retry-after"),
      response.headers.get("ratelimit-reset"),
    );
    if (!response.ok) {
      if (
        protectedQuery &&
        response.status === 409 &&
        asRecord(json)?.code === "CAPABILITY_UNAVAILABLE"
      )
        throw new PersonaV2Error(
          "CAPABILITY_UNAVAILABLE",
          "O Hub recusou a extensão SQL solicitada antes do envio.",
        );
      this.logger.warn("plug-server http error", { method, path, status: response.status });
      throw mapPlugServerFailure(
        { status: response.status, body: json, retryAfterMs },
        this.logger,
        stage,
      );
    }
    const root = asRecord(json);
    const envelope = asRecord(root?.response) ?? asRecord(root?.data) ?? root;
    const item = asRecord(envelope?.item) ?? envelope;
    const rpc = item?.error;
    if (command) {
      // Older result-only envelopes remain readable; explicit correlation cannot be ignored.
      if (
        (protectedQuery && (item?.id !== command.id || (!rpc && !asRecord(item?.result)))) ||
        (item && Object.hasOwn(item, "id") && item.id !== command.id) ||
        (item?.jsonrpc !== undefined && item.jsonrpc !== "2.0") ||
        (item && Object.hasOwn(item, "result") && Object.hasOwn(item, "error")) ||
        (item?.success === false && !rpc) ||
        (item?.success === true && rpc) ||
        (envelope?.success === false && !rpc) ||
        (envelope?.success === true && rpc) ||
        (envelope?.type !== undefined &&
          (envelope.type !== "single" ||
            !asRecord(envelope.item) ||
            typeof envelope.success !== "boolean" ||
            typeof item?.success !== "boolean" ||
            item.id !== command.id))
      )
        throw invalidHubResponse(stage);
    }
    if (asRecord(asRecord(rpc)?.data)?.failure_code === "SOURCE_IDENTITY_MISMATCH") {
      throw new DomainError({
        code: ERROR_CODES.CREDENTIAL_STALE,
        message: "A conexão executora não corresponde à identidade nativa cadastrada.",
        hint: "Suspenda o uso da fonte e revise o cadastro. Não altere SQL ou dialeto nem repita automaticamente.",
        source: "client_token_rpc",
        stage,
        retryable: false,
        details: { failureCode: "SOURCE_IDENTITY_MISMATCH" },
      });
    }
    if (asRecord(asRecord(rpc)?.data)?.failure_code === "SOURCE_STRUCTURE_MISMATCH")
      throw new DomainError({
        code: ERROR_CODES.CREDENTIAL_STALE,
        message: "Estrutura usada pela consulta difere da publicação.",
        hint: "Inspecione, revise e republique a skill; não repita automaticamente.",
        source: "client_token_rpc",
        stage,
        retryable: false,
        details: { failureCode: "SOURCE_STRUCTURE_MISMATCH" },
      });
    if (rpc) {
      const failure = mapPlugServerFailure(
        { status: 200, body: json, retryAfterMs },
        this.logger,
        stage,
      );
      if (protectedQuery && failure.retryable && asRecord(asRecord(rpc)?.data)?.retryable === false)
        throw new DomainError({ ...failure, message: failure.message, retryable: false });
      throw failure;
    }
    return json;
  }
}

const unwrapRpcResult = (body: unknown): Record<string, unknown> => {
  const root = asRecord(body);
  const response = asRecord(root?.response) ?? asRecord(root?.data) ?? root;
  const item = asRecord(response?.item) ?? response;
  return asRecord(item?.result) ?? asRecord(item?.data) ?? item ?? {};
};

const asPositiveInt = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

const readPagination = (result: Record<string, unknown>): SqlExecuteResult["pagination"] => {
  if (result.pagination === undefined) return undefined;
  const pag = asRecord(result.pagination);
  if (!pag) {
    throw invalidHubResponse("sql.execute");
  }
  const page = asPositiveInt(pag.page);
  const pageSize = asPositiveInt(pag.page_size);
  if (
    page === undefined ||
    pageSize === undefined ||
    typeof pag.has_next_page !== "boolean" ||
    typeof pag.has_previous_page !== "boolean" ||
    pag.has_previous_page !== page > 1
  ) {
    throw invalidHubResponse("sql.execute");
  }
  return {
    page,
    pageSize,
    hasNextPage: pag.has_next_page,
    hasPreviousPage: pag.has_previous_page === true,
  };
};

const readColumnsMetadata = (result: Record<string, unknown>): SqlColumnMetadata[] => {
  if (
    result.column_metadata !== undefined &&
    result.columns_metadata !== undefined &&
    !isDeepStrictEqual(result.column_metadata, result.columns_metadata)
  )
    throw invalidHubResponse("sql.execute");
  const raw =
    result.column_metadata !== undefined ? result.column_metadata : result.columns_metadata;
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw invalidHubResponse("sql.execute");
  const out: SqlColumnMetadata[] = [];
  const names = new Set<string>();
  for (const item of raw) {
    const rec = asRecord(item);
    if (!rec) throw invalidHubResponse("sql.execute");
    // Aliases represent one fact, not alternatives that may hide invalid or contradictory data.
    for (const [left, right, kind] of [
      ["name", "column_name", "string"],
      ["type", "data_type", "string"],
      ["nullable", "is_nullable", "boolean"],
      ["odbc_type", "odbcType", "number"],
    ] as const) {
      for (const value of [rec[left], rec[right]]) {
        if (value === undefined) continue;
        if (
          typeof value !== kind ||
          (kind === "number" && !Number.isSafeInteger(value)) ||
          value === ""
        )
          throw invalidHubResponse("sql.execute");
      }
      if (rec[left] !== undefined && rec[right] !== undefined && rec[left] !== rec[right])
        throw invalidHubResponse("sql.execute");
    }
    const name =
      typeof rec.name === "string"
        ? rec.name
        : typeof rec.column_name === "string"
          ? rec.column_name
          : "";
    if (!name || names.has(name.toLowerCase())) throw invalidHubResponse("sql.execute");
    const extra = extraColumnFields.safeParse(rec);
    if (
      !extra.success ||
      (extra.data.ordinal !== undefined && extra.data.ordinal !== out.length + 1)
    )
      throw invalidHubResponse("sql.execute");
    names.add(name.toLowerCase());
    const type =
      typeof rec.type === "string"
        ? rec.type
        : typeof rec.data_type === "string"
          ? rec.data_type
          : undefined;
    const nullable =
      typeof rec.nullable === "boolean"
        ? rec.nullable
        : rec.is_nullable === true
          ? true
          : rec.is_nullable === false
            ? false
            : undefined;
    const odbcType = rec.odbc_type ?? rec.odbcType;
    if (
      (odbcType !== undefined &&
        (typeof odbcType !== "number" || !Number.isSafeInteger(odbcType))) ||
      (rec.type_system !== undefined && typeof rec.type_system !== "string")
    )
      throw invalidHubResponse("sql.execute");
    out.push({
      name,
      ...normalizedFields(extra.data),
      ...(type ? { type } : {}),
      ...(nullable !== undefined ? { nullable } : {}),
      ...(typeof odbcType === "number" && Number.isSafeInteger(odbcType) ? { odbcType } : {}),
      ...(rec.type_system !== undefined
        ? { typeSystem: typeof rec.type_system === "string" ? rec.type_system : "unknown" }
        : {}),
    });
  }
  return out;
};

export const normalizeSqlResult = (body: unknown): SqlExecuteResult => {
  const result = unwrapRpcResult(body);
  const envelope = asRecord(body);
  const resultRecord = asRecord(result);
  const envelopeMeta = asRecord(envelope?.meta);
  const resultMeta = asRecord(resultRecord?.meta);
  const timingsRaw =
    asRecord(envelope?.serverTimings)?.phasesMs ??
    asRecord(resultRecord?.serverTimings)?.phasesMs ??
    asRecord(envelope?.server_timings)?.phases_ms ??
    asRecord(envelopeMeta?.serverTimings)?.phasesMs ??
    asRecord(resultMeta?.serverTimings)?.phasesMs ??
    asRecord(envelopeMeta?.server_timings)?.phases_ms ??
    asRecord(resultMeta?.server_timings)?.phases_ms;
  const serverTimings = asRecord(timingsRaw);
  const executionMeta = resultMeta ?? envelopeMeta;
  if (result.columns !== undefined && !Array.isArray(result.columns))
    throw invalidHubResponse("sql.execute");
  let columns = Array.isArray(result.columns)
    ? result.columns.map((col) => {
        if (typeof col !== "string" || !col) throw invalidHubResponse("sql.execute");
        return col;
      })
    : [];
  if (new Set(columns).size !== columns.length) throw invalidHubResponse("sql.execute");
  const rawRows = result.rows !== undefined ? result.rows : result.data;
  if (!Array.isArray(rawRows)) throw invalidHubResponse("sql.execute");
  const firstRaw: unknown = rawRows[0];
  if (columns.length === 0 && Array.isArray(firstRaw)) {
    columns = firstRaw.map((_cell, index) => `col_${index}`);
  }
  const rows = rawRows.map((row) => {
    if (Array.isArray(row)) {
      if (row.length !== columns.length) throw invalidHubResponse("sql.execute");
      return Object.fromEntries(columns.map((col, index) => [col, row[index]]));
    }
    const record = asRecord(row);
    if (!record) throw invalidHubResponse("sql.execute");
    return record;
  });
  const metadata = readColumnsMetadata(result);
  if (
    Array.isArray(result.columns) &&
    metadata.some((item) => item.ordinal !== undefined && columns[item.ordinal - 1] !== item.name)
  )
    throw invalidHubResponse("sql.execute");
  const inferred =
    columns.length > 0
      ? columns
      : metadata.length > 0
        ? metadata.map((item) => item.name)
        : rows[0]
          ? Object.keys(rows[0])
          : [];
  const pagination = readPagination(result);
  if (result.truncated !== undefined && typeof result.truncated !== "boolean")
    throw invalidHubResponse("sql.execute");
  const rowLimits = [
    result.effective_max_rows,
    result.effectiveMaxRows,
    executionMeta?.effective_max_rows,
    executionMeta?.effectiveMaxRows,
  ].filter((value) => value !== undefined);
  if (rowLimits.some((value) => asPositiveInt(value) === undefined) || new Set(rowLimits).size > 1)
    throw invalidHubResponse("sql.execute");
  const effectiveMaxRows = asPositiveInt(rowLimits[0]);
  return {
    columns: inferred,
    rows,
    ...(typeof result.truncated === "boolean" ? { truncated: result.truncated } : {}),
    ...(pagination ? { pagination } : {}),
    ...(metadata.length > 0 ? { columnsMetadata: metadata } : {}),
    ...(serverTimings
      ? {
          serverTimings: Object.fromEntries(
            Object.entries(serverTimings).filter(
              (entry): entry is [string, number] => typeof entry[1] === "number",
            ),
          ),
        }
      : {}),
    ...(typeof resultRecord?.sql_handling_mode === "string" ||
    typeof resultRecord?.sqlHandlingMode === "string" ||
    typeof executionMeta?.sql_handling_mode === "string" ||
    typeof executionMeta?.sqlHandlingMode === "string"
      ? {
          sqlHandlingMode:
            typeof resultRecord?.sql_handling_mode === "string"
              ? resultRecord.sql_handling_mode
              : typeof resultRecord?.sqlHandlingMode === "string"
                ? resultRecord.sqlHandlingMode
                : typeof executionMeta?.sql_handling_mode === "string"
                  ? executionMeta.sql_handling_mode
                  : (executionMeta?.sqlHandlingMode as string),
        }
      : {}),
    ...(typeof resultRecord?.max_rows_handling === "string" ||
    typeof resultRecord?.maxRowsHandling === "string" ||
    typeof executionMeta?.max_rows_handling === "string" ||
    typeof executionMeta?.maxRowsHandling === "string"
      ? {
          maxRowsHandling:
            typeof resultRecord?.max_rows_handling === "string"
              ? resultRecord.max_rows_handling
              : typeof resultRecord?.maxRowsHandling === "string"
                ? resultRecord.maxRowsHandling
                : typeof executionMeta?.max_rows_handling === "string"
                  ? executionMeta.max_rows_handling
                  : (executionMeta?.maxRowsHandling as string),
        }
      : {}),
    ...(effectiveMaxRows !== undefined ? { effectiveMaxRows } : {}),
  };
};
