import { DomainError } from "../../domain/errors/domain-error.js";
import type {
  HubOwnerProfile,
  OwnerAuthenticationPort,
} from "../../domain/ports/persona-v2.port.js";
import type { PlugServerRestAdapter } from "./plug-server-rest.adapter.js";

export class PersonaOwnerAuthentication implements OwnerAuthenticationPort {
  readonly hubOrigin: string;
  constructor(
    baseUrl: string,
    private readonly hub: PlugServerRestAdapter,
  ) {
    const url = new URL(baseUrl);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      throw new Error("Origem do hub precisa ser canônica.");
    }
    this.hubOrigin = url.origin;
  }
  login(email: string, password: string): Promise<{ accessToken: string; refreshToken?: string }> {
    return this.hub.login(email, password);
  }
  profile(accessToken: string): Promise<HubOwnerProfile> {
    return this.hub.getClientProfile(accessToken);
  }
  async refresh(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken?: string } | null> {
    try {
      const tokens = await this.hub.refresh(refreshToken);
      if (!tokens.accessToken || !tokens.refreshToken) return null;
      return tokens;
    } catch (error) {
      if (
        error instanceof DomainError &&
        (error.code === "USER_AUTH_EXPIRED" ||
          error.code === "UNAUTHENTICATED" ||
          error.code === "CLIENT_NOT_ACTIVE" ||
          (error.details &&
            typeof error.details === "object" &&
            "transportReason" in error.details &&
            error.details.transportReason === "invalid_response"))
      ) {
        return null;
      }
      throw error;
    }
  }
  async logout(refreshToken: string): Promise<boolean> {
    return this.hub.logoutClient(refreshToken);
  }
}
