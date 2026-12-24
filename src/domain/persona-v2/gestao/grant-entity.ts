export type GestaoGrantPrincipalType = "user" | "client";

export type GestaoGrantProfile = "client" | "owner" | "admin";

export interface GestaoGrantRecord {
  readonly id: string;
  readonly principalType: GestaoGrantPrincipalType;
  readonly userId?: string;
  readonly clientId?: string;
  readonly profile: GestaoGrantProfile;
  readonly origin: string;
  readonly proofHash: string;
  readonly actions: readonly string[];
  readonly agentIds: readonly string[] | null;
  readonly personaId: string | null;
  readonly authorityVersionAtIssue: number;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

export class GestaoManagementGrant {
  readonly id: string;
  readonly principalType: GestaoGrantPrincipalType;
  readonly userId?: string;
  readonly clientId?: string;
  readonly profile: GestaoGrantProfile;
  readonly origin: string;
  readonly proofHash: string;
  readonly actions: readonly string[];
  readonly agentIds: readonly string[] | null;
  readonly personaId: string | null;
  readonly authorityVersionAtIssue: number;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;

  constructor(props: GestaoGrantRecord) {
    this.id = props.id;
    this.principalType = props.principalType;
    if (props.userId !== undefined) {
      this.userId = props.userId;
    }
    if (props.clientId !== undefined) {
      this.clientId = props.clientId;
    }
    this.profile = props.profile;
    this.origin = props.origin;
    this.proofHash = props.proofHash;
    this.actions = props.actions;
    this.agentIds = props.agentIds;
    this.personaId = props.personaId;
    this.authorityVersionAtIssue = props.authorityVersionAtIssue;
    this.expiresAt = props.expiresAt;
    this.revokedAt = props.revokedAt;
    this.createdAt = props.createdAt;
  }

  isRevoked(at: Date = new Date()): boolean {
    if (this.revokedAt !== null) {
      return true;
    }
    return this.expiresAt.getTime() <= at.getTime();
  }
}
