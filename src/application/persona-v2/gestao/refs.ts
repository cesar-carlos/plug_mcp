import { HUB_CONTRACT_REF } from "../../use-cases/shared/treinamento-base.js";

/** Execution pin. Gestão must never reuse this for the management surface. */
export const GESTAO_EXECUTION_PIN = HUB_CONTRACT_REF;

/**
 * The published management projection remains provisional. A public
 * OpenAPI digest alone does not promote the management contract.
 */
export const HUB_MANAGEMENT_REF: string | null = null;

export const HUB_MANAGEMENT_REF_STATUS = "provisional" as const;

export const HUB_MANAGEMENT_OBSERVED_HEAD = "2ec5682aa65ccde821df40ceacd883c9e238feb3";

export const GESTAO_ANALYSIS_MCP = "9b55e02efd74a82e4c88824487984922c2f5c464";

export const GESTAO_ANALYSIS_HUB = "2ec5682aa65ccde821df40ceacd883c9e238feb3";

export const GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256 =
  "71a5f38f3e92ef5e551ecf814c93f1de9a1f01033eb313706f3014fbe82e2237";

/** Reviewed public /docs.json for Hub e2ec985, separate from the historical inventory. */
export const GESTAO_PUBLIC_OPENAPI_SHA256 =
  "7f60e2efd073133e1e972aee9d69afc1d0a21bdc1d460ba207b083f3c2b1ddcd";

export const GESTAO_INVENTORY_SOURCE = "docs/features/gestao-plug-server/api.md" as const;

export const GESTAO_INVENTORY_FILE = "contracts/gestao/inventory.json";

export const GESTAO_HUB_PROJECTION_FILE = "contracts/gestao/hub-management-projection.json";
