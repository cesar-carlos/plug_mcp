import {
  GestaoGrantConflictError,
  type GestaoGrantStore,
} from "../../../domain/ports/gestao-grant.port.js";
import type {
  GestaoGrantPrincipalType,
  GestaoManagementGrant,
} from "../../../domain/persona-v2/gestao/grant-entity.js";
import { GestaoManagementGrant as Grant } from "../../../domain/persona-v2/gestao/grant-entity.js";
import type {
  GestaoPrincipalPort,
  GestaoPrincipalSnapshot,
} from "../../../domain/ports/gestao-grant.port.js";

const activeProofKey = (grant: GestaoManagementGrant): string =>
  `${grant.principalType}\0${grant.userId ?? ""}\0${grant.clientId ?? ""}\0${grant.proofHash}`;

export class MemoryGestaoGrantStore implements GestaoGrantStore {
  private readonly store = new Map<string, GestaoManagementGrant>();

  async findById(id: string): Promise<GestaoManagementGrant | null> {
    return this.store.get(id) ?? null;
  }

  async findActiveByProofHash(proofHash: string): Promise<GestaoManagementGrant | null> {
    for (const grant of this.store.values()) {
      if (grant.proofHash === proofHash && grant.revokedAt === null) {
        return grant;
      }
    }
    return null;
  }

  async listByPrincipal(
    principalType: GestaoGrantPrincipalType,
    principalId: string,
  ): Promise<readonly GestaoManagementGrant[]> {
    return [...this.store.values()].filter((grant) =>
      principalType === "user" ? grant.userId === principalId : grant.clientId === principalId,
    );
  }

  async save(grant: GestaoManagementGrant): Promise<void> {
    if (grant.revokedAt === null) {
      const key = activeProofKey(grant);
      for (const existing of this.store.values()) {
        if (existing.id === grant.id || existing.revokedAt !== null) {
          continue;
        }
        if (activeProofKey(existing) === key) {
          throw new GestaoGrantConflictError("Management grant proof already exists");
        }
      }
    }
    this.store.set(grant.id, grant);
  }

  async revoke(
    grantId: string,
    _actorUserId: string | undefined,
    at: Date,
  ): Promise<GestaoManagementGrant | null> {
    const existing = this.store.get(grantId);
    if (!existing) {
      return null;
    }
    if (existing.revokedAt !== null) {
      return existing;
    }
    const revoked = new Grant({ ...existing, revokedAt: at });
    this.store.set(grantId, revoked);
    return revoked;
  }
}

const principalKey = (type: GestaoGrantPrincipalType, id: string): string => `${type}:${id}`;

export class MemoryGestaoPrincipalStore implements GestaoPrincipalPort {
  private readonly store = new Map<string, GestaoPrincipalSnapshot>();

  put(snapshot: GestaoPrincipalSnapshot): void {
    this.store.set(principalKey(snapshot.principalType, snapshot.principalId), snapshot);
  }

  async read(
    principalType: GestaoGrantPrincipalType,
    principalId: string,
  ): Promise<GestaoPrincipalSnapshot | null> {
    return this.store.get(principalKey(principalType, principalId)) ?? null;
  }
}
