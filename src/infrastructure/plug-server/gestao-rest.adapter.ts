import { DomainError } from "../../domain/errors/domain-error.js";
import { ERROR_CODES } from "../../domain/errors/error-codes.js";
import type { LoggerPort } from "../../domain/ports/logger.port.js";
import type {
  GestaoAuthenticationPort,
  GestaoHubProfile,
  GestaoHubTokens,
  GestaoIdentity,
  GestaoLogoutResult,
  GestaoRefreshResult,
} from "../../domain/ports/gestao-web.port.js";

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const hubPath = (
  profile: GestaoHubProfile,
  action: "login" | "refresh" | "logout" | "me",
): string =>
  profile === "client"
    ? action === "me"
      ? "/api/v1/client-auth/me"
      : `/api/v1/client-auth/${action}`
    : action === "me"
      ? "/api/v1/auth/me"
      : `/api/v1/auth/${action}`;

const stageOf = (
  profile: GestaoHubProfile,
  action: "login" | "refresh" | "logout" | "me",
): string => `${profile}.${action}`;

/** Dedicated identity adapter. Does not forward hub cookies or arbitrary paths. */
export class GestaoRestAdapter implements GestaoAuthenticationPort {
  readonly hubOrigin: string;

  constructor(
    baseUrl: string,
    private readonly logger: LoggerPort,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 35_000,
  ) {
    const url = new URL(baseUrl);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      throw new Error("Origem do hub precisa ser canônica.");
    }
    this.hubOrigin = url.origin;
  }

  async login(
    profile: GestaoHubProfile,
    email: string,
    password: string,
  ): Promise<GestaoHubTokens> {
    const json = await this.dispatch(profile, "login", { email, password });
    if (json.status === 204) {
      throw this.invalid(stageOf(profile, "login"));
    }
    if (!json.ok) {
      throw this.failure(profile, "login", json.status);
    }
    const tokens = this.readTokens(json.body);
    if (!tokens) throw this.invalid(stageOf(profile, "login"));
    return tokens;
  }

  async refresh(profile: GestaoHubProfile, refreshToken: string): Promise<GestaoRefreshResult> {
    const json = await this.dispatch(profile, "refresh", { refreshToken });
    if (json.status === 204) return { outcome: "incomplete" };
    if (!json.ok) {
      throw this.failure(profile, "refresh", json.status);
    }
    const tokens = this.readTokens(json.body);
    if (!tokens) return { outcome: "incomplete" };
    return { outcome: "rotated", tokens };
  }

  async logout(profile: GestaoHubProfile, refreshToken: string): Promise<GestaoLogoutResult> {
    try {
      const json = await this.dispatch(profile, "logout", { refreshToken });
      return json.ok ? "revoked" : "unconfirmed";
    } catch {
      return "unconfirmed";
    }
  }

  async profile(profile: GestaoHubProfile, accessToken: string): Promise<GestaoIdentity> {
    const json = await this.dispatch(profile, "me", undefined, accessToken);
    if (!json.ok) {
      throw this.failure(profile, "me", json.status);
    }
    const identity = profile === "client" ? this.readClient(json.body) : this.readUser(json.body);
    if (!identity) throw this.invalid(stageOf(profile, "me"));
    return identity;
  }

  private readTokens(body: unknown): GestaoHubTokens | null {
    const rec = asRecord(body) ?? {};
    const data = asRecord(rec.data) ?? rec;
    const accessToken =
      (typeof data.accessToken === "string" && data.accessToken) ||
      (typeof data.token === "string" && data.token) ||
      "";
    const refreshToken = typeof data.refreshToken === "string" ? data.refreshToken : "";
    if (!accessToken || !refreshToken) return null;
    return { accessToken, refreshToken };
  }

  private readClient(body: unknown): GestaoIdentity | null {
    const root = asRecord(asRecord(body)?.data) ?? asRecord(body);
    const client = asRecord(root?.client) ?? root;
    if (!client || typeof client.id !== "string" || !client.id) return null;
    return { kind: "client", clientId: client.id, active: client.status === "active" };
  }

  private readUser(body: unknown): GestaoIdentity | null {
    const root = asRecord(asRecord(body)?.data) ?? asRecord(body);
    const user = asRecord(root?.user) ?? root;
    if (!user || typeof user.id !== "string" || !user.id) return null;
    return {
      kind: "gestao",
      userId: user.id,
      active: user.status === "active",
      admin: user.role === "admin" || user.isAdmin === true || user.admin === true,
    };
  }

  private failure(
    profile: GestaoHubProfile,
    action: "login" | "refresh" | "logout" | "me",
    status: number,
  ): DomainError {
    const stage = stageOf(profile, action);
    this.logger.warn("gestao hub request failed", { stage, status });
    if (action === "login" && (status === 401 || status === 403)) {
      return new DomainError({
        code: ERROR_CODES.UNAUTHENTICATED,
        message: "Não foi possível entrar.",
        hint: "Confira o perfil e tente novamente. A falha não confirma existência de outra conta.",
        source: "plug_server_http",
        stage,
        retryable: false,
      });
    }
    if (status === 401 || status === 403) {
      return new DomainError({
        code: ERROR_CODES.USER_AUTH_EXPIRED,
        message: "Sessão remota recusada.",
        hint: "Entre novamente no perfil correspondente.",
        source: "plug_server_http",
        stage,
        retryable: false,
      });
    }
    if (status === 429) {
      return new DomainError({
        code: ERROR_CODES.RATE_LIMITED,
        message: "Muitas tentativas. Aguarde antes de tentar novamente.",
        hint: "Não repita automaticamente.",
        source: "plug_server_http",
        stage,
        retryable: true,
      });
    }
    return new DomainError({
      code: ERROR_CODES.PLUG_SERVER_ERROR,
      message: "Não foi possível concluir a solicitação de identidade.",
      hint: "Informe o código de atendimento. Não repita automaticamente.",
      source: "plug_server_http",
      stage,
      retryable: false,
    });
  }

  private invalid(stage: string): DomainError {
    return new DomainError({
      code: ERROR_CODES.PLUG_SERVER_ERROR,
      message: "O hub devolveu uma resposta de identidade incompleta.",
      hint: "Informe o código de atendimento. Não trate ausência de refresh como renovação.",
      source: "plug_server_http",
      stage,
      retryable: false,
      details: { transportReason: "invalid_response" },
    });
  }

  private async dispatch(
    profile: GestaoHubProfile,
    action: "login" | "refresh" | "logout" | "me",
    body: Record<string, string> | undefined,
    accessToken?: string,
  ): Promise<{ ok: boolean; status: number; body: unknown }> {
    const path = hubPath(profile, action);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.hubOrigin}${path}`, {
        method: action === "me" ? "GET" : "POST",
        headers: {
          accept: "application/json",
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new DomainError({
        code: ERROR_CODES.PLUG_SERVER_ERROR,
        message: "Comunicação com o hub não concluída.",
        hint: "Consulte o código de atendimento. Não repita automaticamente.",
        source: "plug_server_http",
        stage: stageOf(profile, action),
        retryable: false,
      });
    }
    const setCookie = response.headers.getSetCookie?.() ?? [];
    if (setCookie.length > 0) {
      this.logger.warn("gestao hub cookie ignored", { stage: stageOf(profile, action) });
    }
    let parsed: unknown = {};
    if (![204, 205].includes(response.status)) {
      try {
        parsed = await response.json();
      } catch {
        parsed = {};
      }
    }
    return { ok: response.ok, status: response.status, body: parsed };
  }
}
