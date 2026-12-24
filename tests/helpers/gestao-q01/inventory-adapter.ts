import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Q01 consumes P00's official inventory when present.
 * Until P00 publishes JSON, the adapter reads the markdown table in api.md.
 * This is not a second inventory matrix.
 */
export const OFFICIAL_INVENTORY_CANDIDATES = [
  "contracts/gestao/inventory.json",
  "docs/features/gestao-plug-server/inventory.json",
  "contracts/gestao-plug-server-inventory.json",
  "contracts/persona-v2-management-inventory.json",
] as const;

export type GestaoQ01InventorySource = "official-json" | "api-markdown";

export interface GestaoQ01InventoryRow {
  readonly id: string;
  readonly operation: string;
  readonly task: string;
  readonly scenario: string;
  readonly transport: string;
  readonly kind: "http" | "rpc";
}

export interface GestaoQ01Inventory {
  readonly source: GestaoQ01InventorySource;
  readonly path: string;
  readonly rows: readonly GestaoQ01InventoryRow[];
}

interface OfficialInventoryFile {
  readonly http?: unknown;
  readonly rpc?: unknown;
  readonly operations?: unknown;
  readonly items?: unknown;
  readonly rows?: unknown;
}

const WORKTREE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

const TABLE_ROW =
  /^\|\s*(H\d{3}|R\d{3})\s*\|\s*([^|]+)\|[^|]*\|[^|]*\|\s*([^|]+)\|\s*([^|]+)\|\s*(V\d{2})\s*\|/;

export const officialInventoryPath = (root = WORKTREE_ROOT): string | null => {
  for (const relative of OFFICIAL_INVENTORY_CANDIDATES) {
    const full = join(root, relative);
    if (existsSync(full)) {
      return full;
    }
  }
  return null;
};

export const loadGestaoQ01Inventory = (root = WORKTREE_ROOT): GestaoQ01Inventory => {
  const official = officialInventoryPath(root);
  if (official) {
    return {
      source: "official-json",
      path: official,
      rows: parseOfficialJson(readFileSync(official, "utf8"), official),
    };
  }
  const markdown = join(root, "docs/features/gestao-plug-server/api.md");
  return {
    source: "api-markdown",
    path: markdown,
    rows: parseApiMarkdown(readFileSync(markdown, "utf8")),
  };
};

export const parseApiMarkdown = (text: string): GestaoQ01InventoryRow[] => {
  const rows: GestaoQ01InventoryRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = TABLE_ROW.exec(line);
    if (!match) {
      continue;
    }
    const id = match[1];
    const operation = match[2];
    const transport = match[3];
    const task = match[4];
    const scenario = match[5];
    if (!id || !operation || !transport || !task || !scenario) {
      continue;
    }
    rows.push({
      id: id.trim(),
      operation: stripTicks(operation),
      task: task.trim(),
      scenario: scenario.trim(),
      transport: stripTicks(transport),
      kind: id.startsWith("R") ? "rpc" : "http",
    });
  }
  return rows;
};

const stripTicks = (value: string): string => value.trim().replaceAll("`", "");

const parseOfficialJson = (raw: string, path: string): GestaoQ01InventoryRow[] => {
  const parsed = JSON.parse(raw) as OfficialInventoryFile;
  const list =
    Array.isArray(parsed.http) && Array.isArray(parsed.rpc)
      ? [...parsed.http, ...parsed.rpc]
      : firstArray(parsed.operations, parsed.items, parsed.rows);
  if (!list) {
    throw new Error(`Inventário oficial sem lista em ${path}`);
  }
  return list.map((item, index) => asOfficialRow(item, path, index));
};

const firstArray = (...candidates: unknown[]): unknown[] | undefined => {
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }
  return undefined;
};

const asOfficialRow = (item: unknown, path: string, index: number): GestaoQ01InventoryRow => {
  if (!item || typeof item !== "object") {
    throw new Error(`Linha inválida em ${path}[${index}]`);
  }
  const rec = item as Record<string, unknown>;
  const id = stringField(rec, ["id", "operationId"]);
  const operation =
    rec.kind === "http" && typeof rec.method === "string" && typeof rec.path === "string"
      ? `${rec.method} ${rec.path}`
      : stringField(rec, ["operation", "method", "rpc", "path"]);
  const task = stringField(rec, ["task", "tarefa"]);
  const scenario = stringField(rec, ["scenario", "caso", "case"]);
  if (!id || !operation || !task || !scenario) {
    throw new Error(`Inventário oficial incompleto em ${path}[${index}]`);
  }
  return {
    id,
    operation,
    task,
    scenario,
    transport: stringField(rec, ["transport", "rest", "rpc"]) ?? "",
    kind: id.startsWith("R") ? "rpc" : "http",
  };
};

const stringField = (rec: Record<string, unknown>, keys: readonly string[]): string | undefined => {
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return undefined;
};

export const duplicateInventoryIds = (rows: readonly GestaoQ01InventoryRow[]): string[] => {
  const seen = new Map<string, number>();
  for (const row of rows) {
    seen.set(row.id, (seen.get(row.id) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id);
};
