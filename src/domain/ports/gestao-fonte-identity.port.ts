import type { GestaoFonteClient } from "../persona-v2/gestao-persistence.js";

/** Vínculo Client confirmado da fonte, para validade do JWT em cache. */
export interface SourceIdentityBindingPort {
  sourceClient(personaId: string, fonteId: string): Promise<GestaoFonteClient | null>;
}
