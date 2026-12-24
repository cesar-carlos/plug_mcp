import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  buildInventory,
  loadInventorySources,
  serializeInventory,
} from "../src/application/persona-v2/gestao/build-inventory.js";
import { GESTAO_INVENTORY_FILE } from "../src/application/persona-v2/gestao/refs.js";

const root = resolve(".");
const hub = process.env.PLUG_SERVER_MANAGEMENT_CHECKOUT;
const inventory = buildInventory(loadInventorySources(root, hub));
const target = resolve(root, GESTAO_INVENTORY_FILE);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, serializeInventory(inventory));
process.stdout.write(
  JSON.stringify({
    success: true,
    file: GESTAO_INVENTORY_FILE,
    http: inventory.http.length,
    rpc: inventory.rpc.length,
    divergences: inventory.divergences.length,
  }) + "\n",
);
