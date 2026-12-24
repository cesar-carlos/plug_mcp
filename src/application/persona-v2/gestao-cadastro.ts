import { randomUUID } from "node:crypto";
import type {
  GestaoCadastroDecisao,
  GestaoCadastroPedido,
  GestaoCadastroPoll,
  GestaoCadastroPollStatus,
  GestaoCadastroRevisao,
  GestaoCadastroUserPedido,
} from "../../domain/persona-v2/gestao/cadastro.js";
import { GestaoFailure } from "../../domain/persona-v2/gestao/erros.js";
import type { GestaoCadastroHubPort } from "../../domain/ports/gestao-cadastro.port.js";

const POLL_STATUSES: readonly GestaoCadastroPollStatus[] = [
  "pending",
  "expired",
  "approved",
  "rejected",
  "blocked",
  "unknown",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const asPollStatus = (value: unknown): GestaoCadastroPollStatus =>
  POLL_STATUSES.includes(value as GestaoCadastroPollStatus)
    ? (value as GestaoCadastroPollStatus)
    : "unknown";

export class GestaoCadastro {
  constructor(
    private readonly hub: GestaoCadastroHubPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async registerClient(input: {
    readonly ownerEmail: string;
    readonly email: string;
    readonly password: string;
    readonly name: string;
    readonly lastName: string;
    readonly mobile?: string;
  }): Promise<GestaoCadastroPedido> {
    const result = await this.hub.registerClient(input);
    if (result.status === 202) {
      return {
        outcome: "generic",
        httpStatus: 202,
        message:
          readString(isRecord(result.body) ? result.body.message : undefined) ??
          "If eligible, your registration request will be processed.",
      };
    }
    if (result.status !== 201 || !isRecord(result.body)) {
      throw this.failure(result.status, "Não foi possível concluir o cadastro.");
    }
    const poll = readString(result.body.registrationPollToken);
    if (!poll) {
      throw this.failure(503, "O hub não devolveu acompanhamento.");
    }
    return {
      outcome: "submitted",
      httpStatus: 201,
      registrationPollToken: poll,
      message: readString(result.body.message) ?? "Client registration pending owner approval",
    };
  }

  async pollClient(token: string): Promise<GestaoCadastroPoll> {
    const result = await this.hub.clientRegistrationStatus(token);
    if (result.status !== 200 || !isRecord(result.body)) {
      return { status: "unknown", decides: false };
    }
    return { status: asPollStatus(result.body.status), decides: false };
  }

  async retryClient(input: {
    readonly ownerEmail: string;
    readonly email: string;
    readonly password: string;
  }): Promise<{ readonly httpStatus: 202; readonly message: string }> {
    const result = await this.hub.retryClientRegistration(input);
    return {
      httpStatus: 202,
      message:
        readString(isRecord(result.body) ? result.body.message : undefined) ??
        "If eligible, a new approval request will be sent.",
    };
  }

  async reviewClient(token: string): Promise<GestaoCadastroRevisao> {
    const result = await this.hub.clientRegistrationReview(token);
    if (result.status !== 200 || !isRecord(result.body)) {
      return {
        kind: "client_registration_review",
        decisionEligible: false,
        tokenStatus: "unknown",
        effectOnGet: false,
      };
    }
    return {
      kind: "client_registration_review",
      decisionEligible: result.body.decisionEligible === true,
      tokenStatus:
        result.body.tokenStatus === "pending" || result.body.tokenStatus === "expired"
          ? result.body.tokenStatus
          : "unknown",
      effectOnGet: false,
    };
  }

  async decideClient(input: {
    readonly token: string;
    readonly action: "approve" | "reject";
    readonly reason?: string;
  }): Promise<GestaoCadastroDecisao> {
    const result =
      input.action === "approve"
        ? await this.hub.approveClientRegistration(input.token)
        : await this.hub.rejectClientRegistration(input.token, input.reason);
    if (result.status === 200) {
      return { decided: true, action: input.action };
    }
    if (result.status === 404 || result.status === 409 || result.status === 410) {
      const httpStatus: 404 | 409 = result.status === 404 ? 404 : 409;
      throw new GestaoFailure(
        result.status === 409 ? "GESTAO_VERSION_CONFLICT" : "GESTAO_FORBIDDEN",
        httpStatus,
        randomUUID(),
        "Este código já foi usado ou não vale para esta rodada.",
      );
    }
    throw this.failure(result.status, "Não foi possível registrar a decisão.");
  }

  async registerUser(input: {
    readonly email: string;
    readonly password: string;
    readonly celular?: string;
  }): Promise<GestaoCadastroUserPedido> {
    const result = await this.hub.registerUser(input);
    if (result.status === 202) {
      return {
        outcome: "generic",
        httpStatus: 202,
        message:
          readString(isRecord(result.body) ? result.body.message : undefined) ??
          "If eligible, your registration request will be processed.",
      };
    }
    if (result.status !== 201 || !isRecord(result.body) || !isRecord(result.body.user)) {
      throw this.failure(result.status, "Não foi possível concluir o cadastro.");
    }
    return {
      outcome: "submitted",
      httpStatus: 201,
      message: readString(result.body.message) ?? "Registration pending approval",
      userId: readString(result.body.user.id) ?? "",
      status: readString(result.body.user.status) ?? "pending",
      role: readString(result.body.user.role) ?? "user",
    };
  }

  async pollUser(token: string): Promise<GestaoCadastroPoll> {
    const result = await this.hub.userRegistrationStatus(token);
    if (result.status === 404) {
      return { status: "unknown", decides: false };
    }
    if (result.status !== 200 || !isRecord(result.body)) {
      return { status: "unknown", decides: false };
    }
    return { status: asPollStatus(result.body.status), decides: false };
  }

  async retryUser(input: {
    readonly email: string;
    readonly password: string;
  }): Promise<{ readonly httpStatus: 202; readonly message: string }> {
    await this.hub.retryUserRegistration(input);
    return {
      httpStatus: 202,
      message: "If eligible, a new approval request will be sent.",
    };
  }

  async reviewUser(token: string): Promise<GestaoCadastroRevisao> {
    const result = await this.hub.userRegistrationReview(token);
    if (result.status !== 200 || !isRecord(result.body)) {
      return {
        kind: "user_registration_review",
        decisionEligible: false,
        tokenStatus: "unknown",
        effectOnGet: false,
      };
    }
    return {
      kind: "user_registration_review",
      decisionEligible: result.body.decisionEligible === true,
      tokenStatus:
        result.body.tokenStatus === "pending" || result.body.tokenStatus === "expired"
          ? result.body.tokenStatus
          : "unknown",
      effectOnGet: false,
    };
  }

  async decideUser(input: {
    readonly token: string;
    readonly action: "approve" | "reject";
    readonly reason?: string;
  }): Promise<GestaoCadastroDecisao> {
    const result =
      input.action === "approve"
        ? await this.hub.approveUserRegistration(input.token)
        : await this.hub.rejectUserRegistration(input.token, input.reason);
    if (result.status === 200) {
      return { decided: true, action: input.action };
    }
    if (result.status === 404 || result.status === 409) {
      throw new GestaoFailure(
        result.status === 409 ? "GESTAO_VERSION_CONFLICT" : "GESTAO_FORBIDDEN",
        result.status,
        randomUUID(),
        "Este código já foi usado ou não vale para esta rodada.",
      );
    }
    throw this.failure(result.status, "Não foi possível registrar a decisão.");
  }

  async requestClientRecovery(email: string): Promise<{ readonly httpStatus: 202 }> {
    await this.hub.requestClientPasswordRecovery(email);
    return { httpStatus: 202 };
  }

  async pollClientRecovery(token: string): Promise<GestaoCadastroPoll> {
    const result = await this.hub.clientPasswordRecoveryStatus(token);
    if (result.status !== 200 || !isRecord(result.body)) {
      return { status: "unknown", decides: false };
    }
    const status = asPollStatus(result.body.status);
    return { status: status === "approved" ? "unknown" : status, decides: false };
  }

  async resetClientRecovery(token: string, newPassword: string): Promise<void> {
    const result = await this.hub.resetClientPassword(token, newPassword);
    if (result.status === 204 || result.status === 200) {
      return;
    }
    throw this.failure(result.status, "Não foi possível redefinir a senha.");
  }

  nowIso(): string {
    return this.now().toISOString();
  }

  private failure(status: number, message: string): GestaoFailure {
    const httpStatus =
      status === 400 || status === 401 || status === 403 || status === 404 || status === 409
        ? status
        : 503;
    const code =
      httpStatus === 401
        ? "GESTAO_AUTH_REQUIRED"
        : httpStatus === 403
          ? "GESTAO_FORBIDDEN"
          : httpStatus === 400
            ? "GESTAO_VALIDATION"
            : httpStatus === 409
              ? "GESTAO_VERSION_CONFLICT"
              : httpStatus === 404
                ? "GESTAO_FORBIDDEN"
                : "GESTAO_UNAVAILABLE";
    return new GestaoFailure(code, httpStatus, randomUUID(), message);
  }
}
