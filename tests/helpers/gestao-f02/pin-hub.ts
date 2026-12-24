import { createHash, randomUUID } from "node:crypto";
import { GestaoFailure } from "../../../src/domain/persona-v2/gestao/erros.js";
import type {
  GestaoAcessoActor,
  GestaoAcessoSessionPort,
  GestaoFonteManutencaoRecord,
  GestaoFonteManutencaoStore,
  GestaoH02AccessWriterPort,
  GestaoH02LeaveResult,
  GestaoHubCredentialPort,
  GestaoM04FonteVerifyInput,
  GestaoM04FonteVerifyPort,
  GestaoM04FonteVerifyResult,
} from "../../../src/domain/ports/gestao-acesso-manutencao.port.js";
import type { GestaoAgenteCliente } from "../../../src/domain/persona-v2/gestao/manutencao.js";

const pairKey = (clientId: string, agentId: string): string => `${clientId}:${agentId}`;

const fingerprint = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex").slice(0, 16);

/**
 * In-memory H02 cycle + M04 verifier. F01 registration never inserts ClientAgentAccess.
 * Hub credential is a distinct map from the source technical token.
 */
export class GestaoF02PinHub
  implements
    GestaoAcessoSessionPort,
    GestaoH02AccessWriterPort,
    GestaoHubCredentialPort,
    GestaoM04FonteVerifyPort,
    GestaoFonteManutencaoStore
{
  readonly sessions = new Map<string, GestaoAcessoActor>();
  readonly approved = new Map<string, { readonly clientId: string; readonly agentId: string }>();
  readonly owners = new Map<string, string>();
  readonly hubTokens = new Map<string, string>();
  readonly fontes = new Map<string, GestaoFonteManutencaoRecord>();
  readonly requests = new Map<
    string,
    { readonly clientId: string; readonly agentId: string; status: "approved" | "revoked" }
  >();
  observedClientIdOverride: string | null = null;
  leaveWriterCalls = 0;

  actor(accessToken: string): GestaoAcessoActor | null {
    return this.sessions.get(accessToken) ?? null;
  }

  seedClient(_input?: { readonly registeredOnly?: boolean }): {
    readonly clientId: string;
    readonly accessToken: string;
  } {
    const clientId = randomUUID();
    const accessToken = `client-${clientId}`;
    this.sessions.set(accessToken, { kind: "client", id: clientId });
    return { clientId, accessToken };
  }

  seedOwner(): { readonly ownerUserId: string; readonly accessToken: string } {
    const ownerUserId = randomUUID();
    const accessToken = `owner-${ownerUserId}`;
    this.sessions.set(accessToken, { kind: "owner", id: ownerUserId });
    return { ownerUserId, accessToken };
  }

  seedAgent(ownerUserId: string): string {
    const agentId = randomUUID();
    this.owners.set(agentId, ownerUserId);
    return agentId;
  }

  grantAccess(clientId: string, agentId: string): void {
    this.approved.set(pairKey(clientId, agentId), { clientId, agentId });
    this.requests.set(pairKey(clientId, agentId), { clientId, agentId, status: "approved" });
  }

  seedFonte(
    record: Omit<GestaoFonteManutencaoRecord, "technicalTokenFingerprint"> & {
      readonly technicalToken: string;
    },
  ): GestaoFonteManutencaoRecord {
    const stored: GestaoFonteManutencaoRecord = {
      sourceId: record.sourceId,
      personaId: record.personaId,
      clientId: record.clientId,
      agentId: record.agentId,
      name: record.name,
      dialect: record.dialect,
      identityHash: record.identityHash,
      trained: record.trained,
      hasPublications: record.hasPublications,
      hasRegistrationReceipt: record.hasRegistrationReceipt,
      authorizationVersion: record.authorizationVersion,
      technicalTokenFingerprint: fingerprint(record.technicalToken),
    };
    this.fontes.set(`${record.personaId}:${record.sourceId}`, stored);
    return stored;
  }

  async hasApprovedAccess(clientId: string, agentId: string): Promise<boolean> {
    return this.approved.has(pairKey(clientId, agentId));
  }

  async listApprovedAgentIds(clientId: string): Promise<readonly string[]> {
    return [...this.approved.values()]
      .filter((row) => row.clientId === clientId)
      .map((row) => row.agentId);
  }

  async leave(input: {
    readonly clientId: string;
    readonly agentIds: readonly string[];
  }): Promise<GestaoH02LeaveResult> {
    this.leaveWriterCalls += 1;
    for (const agentId of input.agentIds) {
      const key = pairKey(input.clientId, agentId);
      this.approved.delete(key);
      const request = this.requests.get(key);
      if (request?.status === "approved") {
        this.requests.set(key, { ...request, status: "revoked" });
      }
    }
    return {
      hubMessage: "Client agent accesses removed successfully",
      remainingAgentIds: await this.listApprovedAgentIds(input.clientId),
    };
  }

  async listApprovedClients(
    ownerUserId: string,
    agentId: string,
  ): Promise<readonly GestaoAgenteCliente[]> {
    if (this.owners.get(agentId) !== ownerUserId) {
      throw new GestaoFailure(
        "GESTAO_FORBIDDEN",
        403,
        randomUUID(),
        "Agente de outro proprietário.",
      );
    }
    return [...this.approved.values()]
      .filter((row) => row.agentId === agentId)
      .map((row) => ({ clientId: row.clientId, approved: true as const }));
  }

  async revoke(input: {
    readonly ownerUserId: string;
    readonly agentId: string;
    readonly clientId: string;
  }): Promise<{ readonly outcome: "removed" | "absent" | "forbidden" }> {
    if (this.owners.get(input.agentId) !== input.ownerUserId) {
      // Same denial as GET listApprovedClients and hub assertAgentOwnership (403).
      return { outcome: "forbidden" };
    }
    const key = pairKey(input.clientId, input.agentId);
    const had = this.approved.delete(key);
    const request = this.requests.get(key);
    if (request?.status === "approved") {
      this.requests.set(key, { ...request, status: "revoked" });
    }
    return { outcome: had ? "removed" : "absent" };
  }

  async read(clientId: string, agentId: string): Promise<{ readonly value: string | null }> {
    return { value: this.hubTokens.get(pairKey(clientId, agentId)) ?? null };
  }

  async write(
    clientId: string,
    agentId: string,
    clientToken: string | null,
  ): Promise<{ readonly value: string | null }> {
    const key = pairKey(clientId, agentId);
    if (clientToken === null) {
      this.hubTokens.delete(key);
      return { value: null };
    }
    this.hubTokens.set(key, clientToken);
    return { value: clientToken };
  }

  async verify(input: GestaoM04FonteVerifyInput): Promise<GestaoM04FonteVerifyResult> {
    const fonte = [...this.fontes.values()].find((row) => row.sourceId === input.sourceId);
    if (!fonte) {
      throw new GestaoFailure("GESTAO_FORBIDDEN", 403, randomUUID(), "Fonte indisponível.");
    }
    return {
      ok: true,
      observedClientId: this.observedClientIdOverride ?? fonte.clientId,
      identityHash: input.identityHash,
    };
  }

  async listByClient(clientId: string): Promise<readonly GestaoFonteManutencaoRecord[]> {
    return [...this.fontes.values()].filter((row) => row.clientId === clientId);
  }

  async get(personaId: string, sourceId: string): Promise<GestaoFonteManutencaoRecord | null> {
    return this.fontes.get(`${personaId}:${sourceId}`) ?? null;
  }

  async save(record: GestaoFonteManutencaoRecord): Promise<void> {
    this.fontes.set(`${record.personaId}:${record.sourceId}`, record);
  }

  async delete(personaId: string, sourceId: string): Promise<void> {
    this.fontes.delete(`${personaId}:${sourceId}`);
  }
}
