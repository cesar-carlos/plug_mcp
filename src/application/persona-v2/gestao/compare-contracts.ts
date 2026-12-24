import type {
  GestaoDivergencia,
  GestaoOperacaoHttp,
} from "../../../domain/persona-v2/gestao/inventario.js";

export interface OpenApiOperation {
  readonly method: string;
  readonly path: string;
}

export const pairKey = (method: string, path: string): string => `${method} ${path}`;

export const compareHttpInventory = (
  http: readonly GestaoOperacaoHttp[],
  openApi: readonly OpenApiOperation[],
): GestaoDivergencia[] => {
  const map = new Set(http.map((row) => pairKey(row.method, row.path)));
  const spec = new Set(openApi.map((row) => pairKey(row.method.toUpperCase(), row.path)));
  const divergences: GestaoDivergencia[] = [];
  for (const row of http) {
    const key = pairKey(row.method, row.path);
    if (!spec.has(key)) {
      divergences.push({
        code: "http_missing_from_openapi",
        summary: `${row.id} ${key} is in api.md and absent from the checkout OpenAPI.`,
      });
    }
  }
  for (const row of openApi) {
    const key = pairKey(row.method.toUpperCase(), row.path);
    if (!map.has(key)) {
      divergences.push({
        code: "openapi_missing_from_map",
        summary: `${key} is mounted/documented in OpenAPI and absent from api.md.`,
      });
    }
  }
  return divergences;
};

export const restContractKeys = (
  paths: Record<string, Record<string, unknown> | null>,
): string[] => {
  const methods = ["get", "post", "put", "patch", "delete"];
  const keys: string[] = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!item) {
      continue;
    }
    for (const method of methods) {
      if (method in item) {
        keys.push(pairKey(method.toUpperCase(), path));
      }
    }
  }
  return keys.sort();
};
