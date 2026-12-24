import type { GestaoExampleKind } from "./schemas.js";

export interface GestaoExampleFile {
  readonly file: string;
  readonly kind: GestaoExampleKind;
}

export const GESTAO_EXAMPLE_FILES: readonly GestaoExampleFile[] = [
  { file: "contracts/gestao/examples/session-client-own.json", kind: "sessao" },
  { file: "contracts/gestao/examples/session-client-additional.json", kind: "sessao" },
  { file: "contracts/gestao/examples/session-user-without-persona.json", kind: "sessao" },
  { file: "contracts/gestao/examples/session-role-lost.json", kind: "sessao" },
  { file: "contracts/gestao/examples/session-refresh-consumed.json", kind: "sessao" },
  { file: "contracts/gestao/examples/access-absent.json", kind: "acesso" },
  { file: "contracts/gestao/examples/access-pending.json", kind: "acesso" },
  { file: "contracts/gestao/examples/access-retry-wait.json", kind: "acesso" },
  { file: "contracts/gestao/examples/access-concurrent-decision.json", kind: "acesso" },
  { file: "contracts/gestao/examples/access-binding-removed.json", kind: "acesso" },
  { file: "contracts/gestao/examples/access-forbidden.json", kind: "acesso" },
  { file: "contracts/gestao/examples/access-lost-response.json", kind: "acesso" },
  { file: "contracts/gestao/examples/source-account-mismatch.json", kind: "fonte" },
  { file: "contracts/gestao/examples/source-approved-selection.json", kind: "fonte" },
  { file: "contracts/gestao/examples/source-identity-mismatch.json", kind: "fonte" },
  { file: "contracts/gestao/examples/source-duplicate.json", kind: "fonte" },
  { file: "contracts/gestao/examples/source-committed-unconfirmed.json", kind: "fonte" },
  { file: "contracts/gestao/examples/grant-by-binding.json", kind: "concessao" },
  { file: "contracts/gestao/examples/grant-empty-selection.json", kind: "concessao" },
  { file: "contracts/gestao/examples/grant-owner-without-persona.json", kind: "concessao" },
  { file: "contracts/gestao/examples/grant-revoked-other-instance.json", kind: "concessao" },
  { file: "contracts/gestao/examples/capability-fields-by-profile.json", kind: "capacidade" },
  { file: "contracts/gestao/examples/capability-support-id.json", kind: "capacidade" },
  { file: "contracts/gestao/examples/capability-version-missing.json", kind: "capacidade" },
  { file: "contracts/gestao/examples/capability-limit-exceeded.json", kind: "capacidade" },
  { file: "contracts/gestao/examples/capability-unavailable.json", kind: "capacidade" },
];
