import type { GestaoSessao, GestaoContaResumo } from "../persona-v2/gestao/sessao.js";
import type {
  GestaoComprovante,
  GestaoDecisao,
  GestaoPedido,
} from "../persona-v2/gestao/acesso.js";
import type { GestaoPreviaFonte, GestaoResultadoFonte } from "../persona-v2/gestao/fonte.js";
import type { GestaoConsentimento } from "../persona-v2/gestao/concessao.js";

/**
 * Ports for wave-1 consumers. P00 freezes the shape; M02/H01/H02/M04 implement.
 * Gestão sessions never read personas, SQL, or business data.
 */
export interface GestaoSessionPort {
  create(session: GestaoSessao): string;
  find(opaqueId: string, now: Date): GestaoSessao | null;
  remove(opaqueId: string): void;
}

export interface GestaoAccountPort {
  list(sessionId: string): Promise<readonly GestaoContaResumo[]>;
  authenticateAdditional(input: {
    sessionId: string;
    email: string;
    password: string;
  }): Promise<GestaoContaResumo>;
}

export interface GestaoAccessPort {
  readPair(input: { accountRef: string; agentId: string }): Promise<GestaoPedido | null>;
  decide(decision: GestaoDecisao): Promise<GestaoComprovante>;
  attempt(attemptId: string): Promise<GestaoComprovante>;
}

export interface GestaoSourcePreviewPort {
  preview(input: GestaoPreviaFonte): Promise<GestaoPreviaFonte>;
  commit(attemptId: string): Promise<GestaoResultadoFonte>;
  recover(attemptId: string): Promise<GestaoResultadoFonte>;
}

export interface GestaoGrantPort {
  readConsent(connectionId: string): Promise<GestaoConsentimento>;
}

export interface GestaoPorts {
  readonly sessions: GestaoSessionPort;
  readonly accounts: GestaoAccountPort;
  readonly access: GestaoAccessPort;
  readonly sources: GestaoSourcePreviewPort;
  readonly grants: GestaoGrantPort;
}
