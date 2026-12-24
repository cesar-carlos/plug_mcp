import { randomBytes, randomUUID } from "node:crypto";
import type {
  GestaoCadastroHubJson,
  GestaoCadastroHubPort,
} from "../../../src/domain/ports/gestao-cadastro.port.js";
import { GestaoF01EmailCapture } from "./email-capture.js";

const opaque = (): string => randomBytes(24).toString("base64url");

interface OwnerUser {
  readonly id: string;
  readonly email: string;
  password: string;
  status: "pending" | "active" | "rejected";
  role: "user";
  celular?: string;
  reviewToken?: string;
  readonly accessToken: string;
}

interface PendingClient {
  readonly id: string;
  readonly userId: string;
  readonly email: string;
  password: string;
  name: string;
  lastName: string;
  status: "pending" | "active" | "rejected" | "blocked";
  mobile?: string;
  thumbnailUrl?: string;
  recoveryToken?: string;
  approvalToken: string | null;
  readonly pollToken: string;
  readonly accessToken: string;
}

export class GestaoF01PinHub implements GestaoCadastroHubPort {
  readonly emails = new GestaoF01EmailCapture();
  readonly users = new Map<string, OwnerUser>();
  readonly clients = new Map<string, PendingClient>();
  readonly oauthClients: readonly unknown[] = [];
  productionPublicResponses = true;
  /** H033: consumed approval codes never decide again in this fake. */
  private readonly consumedApprovalTokens = new Set<string>();

  seedActiveOwner(email: string, password = "OwnerClientReg1"): OwnerUser {
    const user: OwnerUser = {
      id: randomUUID(),
      email: email.toLowerCase(),
      password,
      status: "active",
      role: "user",
      accessToken: opaque(),
    };
    this.users.set(user.email, user);
    return user;
  }

  async registerClient(input: {
    readonly ownerEmail: string;
    readonly email: string;
    readonly password: string;
    readonly name: string;
    readonly lastName: string;
    readonly mobile?: string;
  }): Promise<GestaoCadastroHubJson> {
    const owner = this.users.get(input.ownerEmail.toLowerCase());
    if (owner?.status !== "active") {
      return { status: 400, body: { message: "Owner email is not eligible" } };
    }
    if (this.findClient(input.email)) {
      return {
        status: 202,
        body: { message: "If eligible, your registration request will be processed." },
      };
    }
    const client: PendingClient = {
      id: randomUUID(),
      userId: owner.id,
      email: input.email.toLowerCase(),
      password: input.password,
      name: input.name,
      lastName: input.lastName,
      status: "pending",
      ...(input.mobile !== undefined ? { mobile: input.mobile } : {}),
      approvalToken: opaque(),
      pollToken: opaque(),
      accessToken: opaque(),
    };
    this.clients.set(client.id, client);
    this.emails.capture({
      kind: "client-registration",
      to: owner.email,
      token: client.approvalToken ?? undefined,
      body: `review ${client.email}`,
    });
    const body: Record<string, unknown> = {
      message: "Client registration pending owner approval",
      client: { id: client.id, userId: owner.id, email: client.email, status: "pending" },
      registrationPollToken: client.pollToken,
    };
    if (!this.productionPublicResponses && client.approvalToken) {
      body.approvalToken = client.approvalToken;
    }
    return { status: 201, body };
  }

  async clientRegistrationStatus(token: string): Promise<GestaoCadastroHubJson> {
    const client = [...this.clients.values()].find((row) => row.pollToken === token);
    if (!client) {
      return { status: 200, body: { status: "unknown" } };
    }
    if (client.status === "active") {
      return { status: 200, body: { status: "approved" } };
    }
    if (client.status === "rejected") {
      return { status: 200, body: { status: "rejected" } };
    }
    if (client.status === "blocked") {
      return { status: 200, body: { status: "blocked" } };
    }
    return { status: 200, body: { status: "pending" } };
  }

  /**
   * H031 generic 202 only. This fake does not rotate or invalidate codes, so it
   * does not prove H033 "old link vs new round" after retry, nor Prisma replay.
   * Refuse/approve consume the current token in memory; hub F01 suite proves the pin.
   */
  async retryClientRegistration(input: {
    readonly ownerEmail: string;
    readonly email: string;
    readonly password: string;
  }): Promise<GestaoCadastroHubJson> {
    void input;
    return {
      status: 202,
      body: { message: "If eligible, a new approval request will be sent." },
    };
  }

  async clientRegistrationReview(token: string): Promise<GestaoCadastroHubJson> {
    if (this.consumedApprovalTokens.has(token)) {
      return {
        status: 200,
        body: {
          kind: "client_registration_review",
          decisionEligible: false,
          tokenStatus: "unknown",
        },
      };
    }
    const client = this.clientByApproval(token);
    if (!client) {
      return {
        status: 200,
        body: {
          kind: "client_registration_review",
          decisionEligible: false,
          tokenStatus: "unknown",
        },
      };
    }
    return {
      status: 200,
      body: {
        kind: "client_registration_review",
        decisionEligible: client.status === "pending" && client.approvalToken === token,
        tokenStatus: client.approvalToken === token ? "pending" : "unknown",
        clientEmail: client.email,
        clientStatus: client.status,
      },
    };
  }

  async approveClientRegistration(token: string): Promise<GestaoCadastroHubJson> {
    const client = this.clientByApproval(token);
    if (client?.status !== "pending") {
      return { status: 404, body: { message: "invalid" } };
    }
    client.status = "active";
    this.consumeApproval(token, client);
    return { status: 200, body: { approved: true } };
  }

  async rejectClientRegistration(token: string, reason?: string): Promise<GestaoCadastroHubJson> {
    void reason;
    if (this.consumedApprovalTokens.has(token)) {
      return { status: 404, body: { message: "invalid" } };
    }
    const client = this.clientByApproval(token);
    if (client?.status !== "pending") {
      return { status: 404, body: { message: "invalid" } };
    }
    client.status = "rejected";
    this.consumeApproval(token, client);
    return { status: 200, body: { rejected: true } };
  }

  async registerUser(input: {
    readonly email: string;
    readonly password: string;
    readonly celular?: string;
  }): Promise<GestaoCadastroHubJson> {
    const key = input.email.toLowerCase();
    if (this.users.has(key)) {
      return { status: 409, body: { message: "Email already in use" } };
    }
    const user: OwnerUser = {
      id: randomUUID(),
      email: key,
      password: input.password,
      status: "pending",
      role: "user",
      ...(input.celular !== undefined ? { celular: input.celular } : {}),
      accessToken: opaque(),
    };
    this.users.set(key, user);
    const reviewToken = opaque();
    user.reviewToken = reviewToken;
    this.emails.capture({
      kind: "user-registration",
      to: "admin@local.test",
      token: reviewToken,
      body: `review ${user.email}`,
    });
    const body: Record<string, unknown> = {
      message: "Registration pending approval",
      user: { id: user.id, email: user.email, role: user.role, status: user.status },
    };
    if (!this.productionPublicResponses) {
      body.approvalToken = reviewToken;
    }
    return { status: 201, body };
  }

  async userRegistrationStatus(token: string): Promise<GestaoCadastroHubJson> {
    const hit = this.userByReview(token);
    if (!hit) {
      return { status: 404, body: { message: "not found" } };
    }
    return { status: 200, body: { status: hit.status === "pending" ? "pending" : "expired" } };
  }

  async retryUserRegistration(): Promise<GestaoCadastroHubJson> {
    return {
      status: 202,
      body: { message: "If eligible, a new approval request will be sent." },
    };
  }

  async userRegistrationReview(token: string): Promise<GestaoCadastroHubJson> {
    const user = this.userByReview(token);
    if (!user) {
      return {
        status: 200,
        body: { kind: "user_registration_review", decisionEligible: false, tokenStatus: "unknown" },
      };
    }
    return {
      status: 200,
      body: {
        kind: "user_registration_review",
        decisionEligible: user.status === "pending",
        tokenStatus: "pending",
        email: user.email,
        accountStatus: user.status,
      },
    };
  }

  async approveUserRegistration(token: string): Promise<GestaoCadastroHubJson> {
    const user = this.userByReview(token);
    if (user?.status !== "pending") {
      return { status: 404, body: { message: "invalid" } };
    }
    user.status = "active";
    delete user.reviewToken;
    return { status: 200, body: { approved: true } };
  }

  async rejectUserRegistration(token: string): Promise<GestaoCadastroHubJson> {
    const user = this.userByReview(token);
    if (user?.status !== "pending") {
      return { status: 404, body: { message: "invalid" } };
    }
    user.status = "rejected";
    delete user.reviewToken;
    return { status: 200, body: { rejected: true } };
  }

  async requestClientPasswordRecovery(email: string): Promise<GestaoCadastroHubJson> {
    const client = this.findClient(email);
    if (client) {
      const recovery = opaque();
      client.recoveryToken = recovery;
      this.emails.capture({
        kind: "password-recovery",
        to: client.email,
        token: recovery,
        body: "recovery",
      });
    }
    return {
      status: 202,
      body: { message: "If the account exists, a password recovery email will be sent shortly." },
    };
  }

  async clientPasswordRecoveryStatus(token: string): Promise<GestaoCadastroHubJson> {
    const client = [...this.clients.values()].find((row) => row.recoveryToken === token);
    if (!client) {
      return { status: 200, body: { status: "unknown" } };
    }
    return { status: 200, body: { status: "pending" } };
  }

  async clientPasswordRecoveryReview(token: string): Promise<GestaoCadastroHubJson> {
    return this.clientPasswordRecoveryStatus(token);
  }

  async resetClientPassword(token: string, newPassword: string): Promise<GestaoCadastroHubJson> {
    const client = [...this.clients.values()].find((row) => row.recoveryToken === token);
    if (!client) {
      return { status: 404, body: { message: "invalid" } };
    }
    client.password = newPassword;
    delete client.recoveryToken;
    return { status: 204, body: {} };
  }

  async patchClientMe(
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GestaoCadastroHubJson> {
    if (typeof body.email === "string") {
      return { status: 400, body: { message: "email cannot be changed" } };
    }
    const client = this.clientByAccess(accessToken);
    if (!client) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    if (typeof body.name === "string") {
      client.name = body.name;
    }
    if (typeof body.lastName === "string") {
      client.lastName = body.lastName;
    }
    if (typeof body.mobile === "string" || body.mobile === null) {
      client.mobile = typeof body.mobile === "string" ? body.mobile : undefined;
    }
    if (body.thumbnailUrl === null) {
      client.thumbnailUrl = undefined;
    }
    return { status: 200, body: { client: { id: client.id, name: client.name } } };
  }

  async changeClientPassword(
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GestaoCadastroHubJson> {
    const client = this.clientByAccess(accessToken);
    if (!client) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    if (body.currentPassword !== client.password) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    if (typeof body.newPassword === "string") {
      client.password = body.newPassword;
    }
    return { status: 204, body: {} };
  }

  async uploadClientThumbnail(accessToken: string): Promise<GestaoCadastroHubJson> {
    const client = this.clientByAccess(accessToken);
    if (!client) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    client.thumbnailUrl = "/thumbnails/f01.webp";
    return { status: 200, body: { thumbnailUrl: client.thumbnailUrl } };
  }

  async patchUserMe(
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GestaoCadastroHubJson> {
    const user = this.userByAccess(accessToken);
    if (!user) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    if (typeof body.email === "string") {
      return { status: 400, body: { message: "email cannot be changed" } };
    }
    if (typeof body.celular === "string") {
      user.celular = body.celular;
    }
    return { status: 200, body: { user: { id: user.id, celular: user.celular } } };
  }

  async changeUserPassword(
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GestaoCadastroHubJson> {
    const user = this.userByAccess(accessToken);
    if (!user) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    if (body.currentPassword !== user.password) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    if (typeof body.newPassword === "string") {
      user.password = body.newPassword;
    }
    return { status: 204, body: {} };
  }

  async listOwnedClients(accessToken: string): Promise<GestaoCadastroHubJson> {
    const user = this.userByAccess(accessToken);
    if (!user) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    const clients = [...this.clients.values()].filter((row) => row.userId === user.id);
    return { status: 200, body: { clients, total: clients.length } };
  }

  async getOwnedClient(accessToken: string, clientId: string): Promise<GestaoCadastroHubJson> {
    const user = this.userByAccess(accessToken);
    const client = this.clients.get(clientId);
    if (!user || client?.userId !== user.id) {
      return { status: 404, body: { message: "not found" } };
    }
    return { status: 200, body: { client } };
  }

  async approveOwnedClientRegistration(
    accessToken: string,
    clientId: string,
  ): Promise<GestaoCadastroHubJson> {
    const listed = await this.getOwnedClient(accessToken, clientId);
    if (listed.status !== 200) {
      return listed;
    }
    const client = this.clients.get(clientId);
    if (client?.status !== "pending") {
      return { status: 409, body: { message: "already processed" } };
    }
    client.status = "active";
    if (client.approvalToken) {
      this.consumeApproval(client.approvalToken, client);
    } else {
      client.approvalToken = null;
    }
    return { status: 200, body: { approved: true, clientEmail: client.email } };
  }

  async rejectOwnedClientRegistration(
    accessToken: string,
    clientId: string,
  ): Promise<GestaoCadastroHubJson> {
    const listed = await this.getOwnedClient(accessToken, clientId);
    if (listed.status !== 200) {
      return listed;
    }
    const client = this.clients.get(clientId);
    if (client?.status !== "pending") {
      return { status: 409, body: { message: "already processed" } };
    }
    client.status = "rejected";
    if (client.approvalToken) {
      this.consumeApproval(client.approvalToken, client);
    } else {
      client.approvalToken = null;
    }
    return { status: 200, body: { rejected: true, clientEmail: client.email } };
  }

  async setOwnedClientStatus(
    accessToken: string,
    clientId: string,
    status: "active" | "blocked",
  ): Promise<GestaoCadastroHubJson> {
    const listed = await this.getOwnedClient(accessToken, clientId);
    if (listed.status !== 200) {
      return listed;
    }
    const client = this.clients.get(clientId);
    if (!client || client.status === "pending" || client.status === "rejected") {
      return { status: 409, body: { message: "use registration flow" } };
    }
    client.status = status;
    return { status: 200, body: { client: { id: client.id, status: client.status } } };
  }

  async listClientAgents(accessToken: string): Promise<GestaoCadastroHubJson> {
    const client = this.clientByAccess(accessToken);
    if (!client) {
      return { status: 401, body: { message: "unauthorized" } };
    }
    return {
      status: 200,
      body: { agents: [], agentIds: [], total: 0, count: 0, page: 1, pageSize: 30 },
    };
  }

  clientAccessToken(email: string): string | undefined {
    const client = this.findClient(email);
    return client?.status === "active" ? client.accessToken : undefined;
  }

  ownerAccessToken(email: string): string | undefined {
    return this.users.get(email.toLowerCase())?.accessToken;
  }

  private findClient(email: string): PendingClient | undefined {
    const key = email.toLowerCase();
    return [...this.clients.values()].find((row) => row.email === key);
  }

  private consumeApproval(token: string, client: PendingClient): void {
    this.consumedApprovalTokens.add(token);
    client.approvalToken = null;
  }

  private clientByApproval(token: string): PendingClient | undefined {
    if (this.consumedApprovalTokens.has(token)) {
      return undefined;
    }
    return [...this.clients.values()].find((row) => row.approvalToken === token);
  }

  private clientByAccess(accessToken: string): PendingClient | undefined {
    return [...this.clients.values()].find(
      (row) => row.accessToken === accessToken && row.status === "active",
    );
  }

  private userByAccess(accessToken: string): OwnerUser | undefined {
    return [...this.users.values()].find((row) => row.accessToken === accessToken);
  }

  private userByReview(token: string): OwnerUser | undefined {
    return [...this.users.values()].find((row) => row.reviewToken === token);
  }
}
