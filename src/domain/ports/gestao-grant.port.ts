import type { GestaoManagementGrant } from "../persona-v2/gestao/grant-entity.js";
import type { GestaoGrantPrincipalType } from "../persona-v2/gestao/grant-entity.js";

export type GestaoPrincipalStatus = "pending" | "active" | "rejected" | "blocked";

export type GestaoPrincipalRole = "user" | "admin" | "client" | "none";

export interface GestaoPrincipalSnapshot {
  readonly principalType: GestaoGrantPrincipalType;
  readonly principalId: string;
  readonly status: GestaoPrincipalStatus;
  readonly role: GestaoPrincipalRole;
  readonly authorityVersion: number;
  readonly credentialsUpdatedAt: Date;
}

export interface GestaoGrantStore {
  findById(id: string): Promise<GestaoManagementGrant | null>;
  findActiveByProofHash(proofHash: string): Promise<GestaoManagementGrant | null>;
  listByPrincipal(
    principalType: GestaoGrantPrincipalType,
    principalId: string,
  ): Promise<readonly GestaoManagementGrant[]>;
  save(grant: GestaoManagementGrant): Promise<void>;
  revoke(
    grantId: string,
    actorUserId: string | undefined,
    at: Date,
  ): Promise<GestaoManagementGrant | null>;
}

export interface GestaoPrincipalPort {
  read(
    principalType: GestaoGrantPrincipalType,
    principalId: string,
  ): Promise<GestaoPrincipalSnapshot | null>;
}

export class GestaoGrantConflictError extends Error {
  readonly code = "CONFLICT" as const;

  constructor(message: string) {
    super(message);
    this.name = "GestaoGrantConflictError";
  }
}
