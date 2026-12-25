import { HUB_CONTRACT_REF } from "../../use-cases/shared/treinamento-base.js";

/** Execution pin. Gestão must never reuse this for the management surface. */
export const GESTAO_EXECUTION_PIN = HUB_CONTRACT_REF;

/**
 * The published management projection remains provisional. A public
 * OpenAPI digest alone does not promote the management contract.
 */
export const HUB_MANAGEMENT_REF: string | null = null;

export const HUB_MANAGEMENT_REF_STATUS = "provisional" as const;

/** Observed management surface, independent of the original analysis and the execution pin. */
export const HUB_MANAGEMENT_OBSERVED_HEAD = "718910b5f8afc55fd58946143b41964061102b7d";

export const GESTAO_HUB_PROJECTION_SHA256 =
  "055ddca3347d766577b896dab6afdb186d38474df8936599192cce86b46ea50d";

export const GESTAO_ANALYSIS_MCP = "9b55e02efd74a82e4c88824487984922c2f5c464";

export const GESTAO_ANALYSIS_HUB = "2ec5682aa65ccde821df40ceacd883c9e238feb3";

export const GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256 =
  "71a5f38f3e92ef5e551ecf814c93f1de9a1f01033eb313706f3014fbe82e2237";

/** Reviewed public /docs.json for Hub 718910b, separate from the historical inventory. */
export const GESTAO_PUBLIC_OPENAPI_SHA256 =
  "e2e7bcc3ad36d4f9106be189cf6a4f2e29b77e30d86efecd8e33138110b2b575";

export const GESTAO_INVENTORY_SOURCE = "docs/features/gestao-plug-server/api.md" as const;

export const GESTAO_INVENTORY_FILE = "contracts/gestao/inventory.json";

export const GESTAO_HUB_PROJECTION_FILE = "contracts/gestao/hub-management-projection.json";
