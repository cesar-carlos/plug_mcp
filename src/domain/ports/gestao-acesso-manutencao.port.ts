import type {
  GestaoAgenteCliente,
  GestaoAcessoItemOutcome,
  GestaoFonteImpacto,
} from "../persona-v2/gestao/manutencao.js";

export interface GestaoH02LeaveResult {
  readonly hubMessage: string | null;
  readonly remainingAgentIds: readonly string[];
}

export interface GestaoH02AccessWriterPort {
  hasApprovedAccess(clientId: string, agentId: string): Promise<boolean>;
  listApprovedAgentIds(clientId: string): Promise<readonly string[]>;
  /** H02 cycle writer. Never a parallel pin writer invented by F02. */
  leave(input: {
    readonly clientId: string;
    readonly agentIds: readonly string[];
  }): Promise<GestaoH02LeaveResult>;
  listApprovedClients(
    ownerUserId: string,
    agentId: string,
  ): Promise<readonly GestaoAgenteCliente[]>;
  /**
   * H02 cycle writer for owner revoke of one pair.
   * `forbidden` is ownership denial (hub `assertAgentOwnership`); HTTP must be 403, never 200.
   */
  revoke(input: {
    readonly ownerUserId: string;
    readonly agentId: string;
    readonly clientId: string;
  }): Promise<{ readonly outcome: GestaoAcessoItemOutcome }>;
}

export interface GestaoHubCredentialPort {
  read(clientId: string, agentId: string): Promise<{ readonly value: string | null }>;
  write(
    clientId: string,
    agentId: string,
    clientToken: string | null,
  ): Promise<{ readonly value: string | null }>;
}

export interface GestaoM04FonteVerifyInput {
  readonly sourceId: string;
  readonly expectedClientId: string;
  readonly identityHash: string;
  readonly dialect: "postgres" | "mssql" | "sybase";
  readonly technicalToken: string;
}

export interface GestaoM04FonteVerifyResult {
  readonly ok: true;
  readonly observedClientId: string;
  readonly identityHash: string;
}

export interface GestaoM04FonteVerifyPort {
  verify(input: GestaoM04FonteVerifyInput): Promise<GestaoM04FonteVerifyResult>;
}

export interface GestaoFonteManutencaoRecord {
  readonly sourceId: string;
  readonly personaId: string;
  readonly clientId: string;
  readonly agentId: string;
  readonly name: string;
  readonly dialect: "postgres" | "mssql" | "sybase";
  readonly identityHash: string;
  readonly trained: boolean;
  readonly hasPublications: boolean;
  readonly hasRegistrationReceipt: boolean;
  readonly authorizationVersion: number;
  readonly technicalTokenFingerprint: string;
}

export interface GestaoFonteManutencaoStore {
  listByClient(clientId: string): Promise<readonly GestaoFonteManutencaoRecord[]>;
  get(personaId: string, sourceId: string): Promise<GestaoFonteManutencaoRecord | null>;
  save(record: GestaoFonteManutencaoRecord): Promise<void>;
  delete(personaId: string, sourceId: string): Promise<void>;
}

export interface GestaoAcessoActor {
  readonly kind: "client" | "owner";
  readonly id: string;
}

export interface GestaoAcessoSessionPort {
  actor(accessToken: string): GestaoAcessoActor | null;
}

export type { GestaoFonteImpacto };
