import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  GestaoDivergencia,
  GestaoInventario,
  GestaoOperacaoHttp,
} from "../../../domain/persona-v2/gestao/inventario.js";
import {
  GESTAO_ANALYSIS_HUB,
  GESTAO_ANALYSIS_MCP,
  GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256,
  GESTAO_EXECUTION_PIN,
  GESTAO_PUBLIC_OPENAPI_SHA256,
  HUB_MANAGEMENT_OBSERVED_HEAD,
  HUB_MANAGEMENT_REF,
  HUB_MANAGEMENT_REF_STATUS,
} from "./refs.js";
import { assertInventoryInvariants, parseApiMarkdown } from "./parse-api-md.js";
import { compareHttpInventory, pairKey, restContractKeys } from "./compare-contracts.js";

export interface InventorySources {
  readonly root: string;
  readonly markdown: string;
  readonly restContract?: Record<string, unknown>;
  readonly hubOperations?: readonly { method: string; path: string }[];
  readonly hubProjection?: Record<string, unknown>;
  readonly mcpHead?: string | null;
  readonly hubHead?: string | null;
  readonly checkoutOpenApiSha256?: string | null;
}

const gitHead = (repo: string): string | null => {
  try {
    return execFileSync("git", ["-c", `safe.directory=${repo}`, "-C", repo, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function checkPublicManagementSpec(
  bytes: Buffer,
  http: readonly GestaoOperacaoHttp[],
): string {
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== GESTAO_PUBLIC_OPENAPI_SHA256)
    throw new Error("Public OpenAPI differs from the reviewed SHA-256.");
  const paths = asRecord(asRecord(JSON.parse(bytes.toString("utf8"))).paths);
  const operations = Object.entries(paths).flatMap(([path, item]) =>
    Object.keys(asRecord(item))
      .filter((method) =>
        ["get", "post", "patch", "put", "delete", "head", "options", "trace"].includes(method),
      )
      .map((method) => ({ method, path })),
  );
  if (operations.length !== http.length || compareHttpInventory(http, operations).length)
    throw new Error("Public OpenAPI operations differ from the management inventory.");
  return digest;
}

export function checkManagementCheckout(root: string, hubRoot: string): void {
  if (!hubRoot.trim()) throw new Error("Empty management checkout path.");
  const current = readFileSync(resolve(hubRoot, "contracts/plug-mcp-management-v1.json"));
  const frozen = readFileSync(resolve(root, "contracts/gestao/hub-management-projection.json"));
  if (!current.equals(frozen))
    throw new Error("Explicit Hub checkout differs from the frozen management projection.");
}

export const loadInventorySources = (root: string, hubRoot?: string): InventorySources => {
  const markdown = readFileSync(resolve(root, "docs/features/gestao-plug-server/api.md"), "utf8");
  const restPath = resolve(root, "contracts/plug-mcp-rest-v1.json");
  const restContract = existsSync(restPath)
    ? (JSON.parse(readFileSync(restPath, "utf8")) as Record<string, unknown>)
    : undefined;
  const hub = hubRoot ?? resolve(root, "../plug_server");
  let hubOperations: InventorySources["hubOperations"];
  let hubProjection: Record<string, unknown> | undefined;
  let checkoutOpenApiSha256: string | null = null;
  const explicitProjection = resolve(hub, "contracts/plug-mcp-management-v1.json");
  if (hubRoot !== undefined && (!hubRoot.trim() || !existsSync(explicitProjection)))
    throw new Error("Missing explicit management projection.");
  const projectionCandidates =
    hubRoot !== undefined
      ? [explicitProjection]
      : [
          resolve(root, "contracts/gestao/hub-management-projection.json"),
          resolve(hub, "contracts/plug-mcp-management-v1.json"),
        ];
  for (const file of projectionCandidates) {
    if (!existsSync(file)) {
      continue;
    }
    hubProjection = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const api = asRecord(hubProjection.api);
    const operations = Array.isArray(api.operations) ? api.operations : [];
    hubOperations = operations
      .map((row) => {
        const item = asRecord(row);
        return typeof item.method === "string" && typeof item.path === "string"
          ? { method: item.method, path: item.path }
          : null;
      })
      .filter((row): row is { method: string; path: string } => row !== null);
    checkoutOpenApiSha256 =
      typeof api.specSha256 === "string"
        ? api.specSha256
        : typeof hubProjection.specSha256 === "string"
          ? hubProjection.specSha256
          : null;
    break;
  }
  return {
    root,
    markdown,
    restContract,
    hubOperations,
    hubProjection,
    mcpHead: gitHead(root),
    hubHead: existsSync(hub) ? gitHead(hub) : null,
    checkoutOpenApiSha256,
  };
};

const restSimMismatch = (
  http: readonly GestaoOperacaoHttp[],
  restContract: Record<string, unknown> | undefined,
): GestaoDivergencia[] => {
  if (!restContract) {
    return [
      { code: "rest_contract_missing", summary: "contracts/plug-mcp-rest-v1.json is missing." },
    ];
  }
  const keys = new Set(
    restContractKeys(
      asRecord(restContract.paths) as Record<string, Record<string, unknown> | null>,
    ),
  );
  const divergences: GestaoDivergencia[] = [];
  for (const row of http) {
    const key = pairKey(row.method, row.path);
    if (row.restContract && !keys.has(key)) {
      divergences.push({
        code: "rest_sim_missing_from_execution_contract",
        summary: `${row.id} ${key} is REST=Sim in api.md and absent from plug-mcp-rest-v1.json.`,
      });
    }
    if (!row.restContract && keys.has(key)) {
      divergences.push({
        code: "execution_contract_not_marked_rest_sim",
        summary: `${row.id} ${key} is in the execution contract but REST=Não in api.md.`,
      });
    }
  }
  return divergences;
};

export const buildInventory = (sources: InventorySources): GestaoInventario => {
  const parsed = parseApiMarkdown(sources.markdown);
  assertInventoryInvariants(parsed);
  const divergences: GestaoDivergencia[] = [
    {
      code: "execution_pin_preserved",
      summary: `HUB_CONTRACT_REF remains ${GESTAO_EXECUTION_PIN}; gestão does not replace it.`,
    },
    {
      code: "management_ref_provisional",
      summary:
        HUB_MANAGEMENT_REF === null
          ? "HUB_MANAGEMENT_REF is null until a reviewed hub commit contains the management contract."
          : `HUB_MANAGEMENT_REF=${HUB_MANAGEMENT_REF}`,
    },
    {
      code: "rest_execution_contract_is_subset",
      summary:
        "plug-mcp-rest-v1.json / v2.2.0 cover 15 HTTP operations. The remaining inventory IDs are out of the execution recorte.",
    },
  ];
  if (
    sources.checkoutOpenApiSha256 &&
    sources.checkoutOpenApiSha256 !== GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256
  ) {
    divergences.push({
      code: "public_openapi_sha_not_reproduced",
      summary: `Historical OpenAPI SHA-256 ${GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256}. Checkout spec SHA-256 ${sources.checkoutOpenApiSha256}. V01 compares method and path pairs and validates supplied public bytes independently.`,
    });
  }
  divergences.push(...restSimMismatch(parsed.http, sources.restContract));
  if (sources.hubOperations) {
    divergences.push(...compareHttpInventory(parsed.http, sources.hubOperations));
  } else {
    divergences.push({
      code: "hub_openapi_not_compared",
      summary:
        "Hub management projection was not found. V01 still checks uniqueness and executors from api.md; OpenAPI pair comparison is pending the hub generator.",
    });
  }
  return {
    version: "1.0.0",
    source: "docs/features/gestao-plug-server/api.md",
    analysis: {
      mcp: GESTAO_ANALYSIS_MCP,
      hub: GESTAO_ANALYSIS_HUB,
      publicOpenApiSha256: GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256,
      executionPin: GESTAO_EXECUTION_PIN,
    },
    observed: {
      mcpHead: null,
      hubHead: HUB_MANAGEMENT_OBSERVED_HEAD,
      publicOpenApiSha256: GESTAO_PUBLIC_OPENAPI_SHA256,
      checkoutOpenApiSha256: sources.checkoutOpenApiSha256 ?? null,
      managementRef: HUB_MANAGEMENT_REF,
      managementRefStatus: HUB_MANAGEMENT_REF_STATUS,
    },
    http: parsed.http,
    rpc: parsed.rpc,
    divergences,
  };
};

export const serializeInventory = (inventory: GestaoInventario): string =>
  `${JSON.stringify(inventory, null, 2)}\n`;

export const inventoryFingerprint = (inventory: GestaoInventario): string =>
  createHash("sha256")
    .update(
      JSON.stringify({
        http: inventory.http,
        rpc: inventory.rpc,
      }),
    )
    .digest("hex");
