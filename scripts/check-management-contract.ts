import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildInventory,
  checkPublicManagementSpec,
  checkManagementCheckout,
  inventoryFingerprint,
  loadInventorySources,
  serializeInventory,
} from "../src/application/persona-v2/gestao/build-inventory.js";
import { GESTAO_EXAMPLE_FILES } from "../src/application/persona-v2/gestao/examples.js";
import { gestaoExampleSchemas } from "../src/application/persona-v2/gestao/schemas.js";
import {
  GESTAO_ANALYSIS_HUB,
  GESTAO_ANALYSIS_MCP,
  GESTAO_EXECUTION_PIN,
  GESTAO_HUB_PROJECTION_FILE,
  GESTAO_HUB_PROJECTION_SHA256,
  GESTAO_INVENTORY_FILE,
  HUB_MANAGEMENT_REF,
  HUB_MANAGEMENT_REF_STATUS,
} from "../src/application/persona-v2/gestao/refs.js";
import { HUB_CONTRACT_REF } from "../src/application/use-cases/shared/treinamento-base.js";
import {
  assertInventoryInvariants,
  parseApiMarkdown,
} from "../src/application/persona-v2/gestao/parse-api-md.js";

const root = resolve(".");
if (HUB_CONTRACT_REF !== GESTAO_EXECUTION_PIN) {
  throw new Error("Management checker must not drift from HUB_CONTRACT_REF.");
}
if (HUB_MANAGEMENT_REF === GESTAO_EXECUTION_PIN) {
  throw new Error("HUB_MANAGEMENT_REF must not reuse the execution pin.");
}

const checkout = process.env.PLUG_SERVER_MANAGEMENT_CHECKOUT;
if (checkout !== undefined) checkManagementCheckout(root, checkout);
const sources = loadInventorySources(root, process.env.PLUG_SERVER_MANAGEMENT_CHECKOUT);
const parsed = parseApiMarkdown(sources.markdown);
assertInventoryInvariants(parsed);
const paths = new Set(parsed.http.map((row) => row.path)).size;
if (parsed.http.length !== 84 || paths !== 76 || parsed.rpc.length !== 23) {
  throw new Error(
    `Expected 84 HTTP operations on 76 paths and 23 RPC rows, got ${parsed.http.length}/${paths}/${parsed.rpc.length}.`,
  );
}
const missingOwner = [...parsed.http, ...parsed.rpc].filter((row) => !row.executor);
if (missingOwner.length > 0) {
  throw new Error(`Operations without executor: ${missingOwner.map((row) => row.id).join(", ")}`);
}

const inventory = buildInventory(sources);
const publicFile = process.env.PLUG_SERVER_PUBLIC_OPENAPI_FILE;
const publicSpecSha256 =
  publicFile === undefined
    ? null
    : checkPublicManagementSpec(readFileSync(resolve(publicFile)), inventory.http);
const serialized = serializeInventory(inventory);
const committed = readFileSync(resolve(root, GESTAO_INVENTORY_FILE), "utf8");
if (committed !== serialized) {
  throw new Error(`${GESTAO_INVENTORY_FILE} is stale; run npm run management:inventory`);
}

const blocking = inventory.divergences.filter((row) =>
  [
    "http_missing_from_openapi",
    "openapi_missing_from_map",
    "rest_sim_missing_from_execution_contract",
  ].includes(row.code),
);
if (blocking.length > 0) {
  throw new Error(`V01 blocking divergences:\n${blocking.map((row) => row.summary).join("\n")}`);
}

for (const example of GESTAO_EXAMPLE_FILES) {
  const schema = gestaoExampleSchemas[example.kind];
  schema.parse(JSON.parse(readFileSync(resolve(root, example.file), "utf8")));
}

const projection = resolve(root, GESTAO_HUB_PROJECTION_FILE);
if (!existsSync(projection)) {
  throw new Error(`${GESTAO_HUB_PROJECTION_FILE} is required as a local frozen projection.`);
}
const projectionSha256 = createHash("sha256").update(readFileSync(projection)).digest("hex");
if (projectionSha256 !== GESTAO_HUB_PROJECTION_SHA256) {
  throw new Error("Frozen management projection differs from the observed Hub revision.");
}

process.stdout.write(
  JSON.stringify({
    success: true,
    checkoutCompared: checkout !== undefined,
    publicSpecSha256,
    checker: "management",
    mixedWithTrainingCheck: false,
    executionPin: GESTAO_EXECUTION_PIN,
    managementRef: HUB_MANAGEMENT_REF,
    managementRefStatus: HUB_MANAGEMENT_REF_STATUS,
    http: inventory.http.length,
    paths,
    rpc: inventory.rpc.length,
    examples: GESTAO_EXAMPLE_FILES.length,
    fingerprint: inventoryFingerprint(inventory),
    projectionSha256,
    observedHub: inventory.observed.hubHead,
    liveHeads: { mcp: sources.mcpHead ?? null, hub: sources.hubHead ?? null },
    analysisHeads: { mcp: GESTAO_ANALYSIS_MCP, hub: GESTAO_ANALYSIS_HUB },
    divergences: inventory.divergences.map((row) => row.code),
  }) + "\n",
);
