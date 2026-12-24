export type GestaoHubProfile = "client" | "gestao";

export interface GestaoHubTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
}

export type GestaoRefreshResult =
  | { readonly outcome: "rotated"; readonly tokens: GestaoHubTokens }
  | { readonly outcome: "incomplete" };

export type GestaoLogoutResult = "revoked" | "unconfirmed";

export interface GestaoClientIdentity {
  readonly kind: "client";
  readonly clientId: string;
  readonly active: boolean;
}

export interface GestaoUserIdentity {
  readonly kind: "gestao";
  readonly userId: string;
  readonly active: boolean;
  readonly admin: boolean;
}

export type GestaoIdentity = GestaoClientIdentity | GestaoUserIdentity;

/** Typed hub identity calls. Never a generic HTTP proxy and never Set-Cookie from the hub. */
export interface GestaoAuthenticationPort {
  readonly hubOrigin: string;
  login(profile: GestaoHubProfile, email: string, password: string): Promise<GestaoHubTokens>;
  refresh(profile: GestaoHubProfile, refreshToken: string): Promise<GestaoRefreshResult>;
  logout(profile: GestaoHubProfile, refreshToken: string): Promise<GestaoLogoutResult>;
  profile(profile: GestaoHubProfile, accessToken: string): Promise<GestaoIdentity>;
}

export interface GestaoUserSession {
  readonly userId: string;
  readonly hubOrigin: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly refreshVersion: number;
  readonly admin: boolean;
  readonly expiresAt: Date;
  readonly generation: number;
}

export interface OpaqueSessionPort<T extends { readonly expiresAt: Date }> {
  create(session: T): string;
  find(opaqueId: string, now: Date): T | null;
  replace(opaqueId: string, session: T, now: Date): boolean;
  remove(opaqueId: string): void;
}

export type GestaoUserSessionPort = OpaqueSessionPort<GestaoUserSession>;

export interface AdditionalAccountBinding {
  readonly accountRef: string;
  readonly clientId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly refreshVersion: number;
  readonly active: boolean;
}

export interface GestaoAccountSummary {
  readonly accountRef: string;
  readonly clientId: string;
  readonly active: boolean;
}

export interface GestaoSessionView {
  readonly profile: "gestao";
  readonly userId: string;
  readonly active: boolean;
  readonly admin: boolean;
  readonly expiresAt: Date;
}

export interface GestaoClientAccountsView {
  readonly ownerClientId: string;
  readonly contas: readonly GestaoAccountSummary[];
}

/** Server-side lookup. Access tokens never enter HTTP JSON. */
export interface GestaoResolvedAccount {
  readonly accountRef: string;
  readonly clientId: string;
  readonly active: boolean;
  readonly accessToken: string;
}

export interface GestaoWebLogoutView {
  readonly local: true;
  readonly remote: "revoked" | "unconfirmed" | "skipped";
  readonly message?: string;
}
