import type {
  GestaoCanalIa,
  GestaoHttpMethod,
  GestaoOperacaoHttp,
  GestaoOperacaoRpc,
  GestaoRpcPresence,
} from "../../../domain/persona-v2/gestao/inventario.js";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const IA_CHANNELS = [
  "Consultar",
  "Solicitar",
  "Confirmar",
  "Protegido",
  "Assistir",
  "Executar",
] as const;
const HTTP_OP = /`(GET|POST|PUT|PATCH|DELETE) (\/[^`]+)`/;
const RPC_OP = /`([a-z][a-zA-Z0-9._]+)`/;
const ID_TOKEN = /\b([HR]\d{3})\b/g;
const RANGE = /\b([HR])(\d{3})\s+a\s+\1(\d{3})\b/g;

export interface ParsedApiMap {
  readonly http: GestaoOperacaoHttp[];
  readonly rpc: GestaoOperacaoRpc[];
}

const isHttpMethod = (value: string): value is GestaoHttpMethod =>
  (HTTP_METHODS as readonly string[]).includes(value);

const isCanalIa = (value: string): value is GestaoCanalIa =>
  (IA_CHANNELS as readonly string[]).includes(value);

const cells = (line: string): string[] =>
  line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());

const expandRange = (kind: string, start: string, end: string): string[] => {
  const from = Number.parseInt(start, 10);
  const to = Number.parseInt(end, 10);
  if (!Number.isInteger(from) || !Number.isInteger(to) || to < from) {
    throw new Error(`Invalid ID range ${kind}${start} a ${kind}${end}`);
  }
  const out: string[] = [];
  for (let n = from; n <= to; n += 1) {
    out.push(`${kind}${String(n).padStart(3, "0")}`);
  }
  return out;
};

const parseIdList = (resources: string): string[] => {
  const ids: string[] = [];
  const remaining = resources
    .replaceAll(RANGE, (match, kind: string, start: string, end: string) => {
      ids.push(...expandRange(kind, start, end));
      return " ".repeat(match.length);
    })
    .replaceAll(/\be\b/g, ",");
  for (const match of remaining.matchAll(ID_TOKEN)) {
    const id = match[1];
    if (id !== undefined) {
      ids.push(id);
    }
  }
  return [...new Set(ids)];
};

export const parseExecutorMap = (markdown: string): Map<string, string> => {
  const heading = markdown.indexOf("### Quem executa");
  if (heading < 0) {
    throw new Error("api.md is missing the executor section.");
  }
  const section = markdown.slice(heading);
  const map = new Map<string, string>();
  for (const line of section.split("\n")) {
    if (!line.includes("|") || line.includes("Recursos") || /^\|[\s:-]+\|/.test(line)) {
      if (map.size > 0 && line.startsWith("## ")) {
        break;
      }
      continue;
    }
    const cols = cells(line);
    const resources = cols[0];
    const executor = cols[1];
    if (resources === undefined || executor === undefined || !/[HR]\d{3}/.test(resources)) {
      continue;
    }
    for (const id of parseIdList(resources)) {
      map.set(id, executor);
    }
  }
  return map;
};

const parseHttp = (cols: string[], executor: string): GestaoOperacaoHttp => {
  const id = cols[0] ?? "";
  const op = cols[1] ?? "";
  const match = HTTP_OP.exec(op);
  const method = match?.[1];
  const path = match?.[2];
  const canalIa = cols[3] ?? "";
  const rest = cols[4] ?? "";
  const tarefa = cols[5] ?? "";
  const caso = cols[6] ?? "";
  const resultado = cols[7] ?? "";
  if (
    !id ||
    method === undefined ||
    !isHttpMethod(method) ||
    path === undefined ||
    !isCanalIa(canalIa)
  ) {
    throw new Error(`Invalid HTTP row for ${id}`);
  }
  if (rest !== "Sim" && rest !== "Não") {
    throw new Error(`${id} REST column must be Sim or Não.`);
  }
  if (!tarefa || !/^V\d{2}$/.test(caso) || !resultado) {
    throw new Error(`${id} is missing task, V case, or result.`);
  }
  return {
    kind: "http",
    id,
    method,
    path,
    executor,
    tarefa,
    caso,
    canalIa,
    restContract: rest === "Sim",
    resultado,
  };
};

const parseRpc = (cols: string[], executor: string): GestaoOperacaoRpc => {
  const id = cols[0] ?? "";
  const op = cols[1] ?? "";
  const match = RPC_OP.exec(op);
  const method = match?.[1];
  const canalIa = cols[3] ?? "";
  const rpcRaw = cols[4] ?? "";
  const tarefa = cols[5] ?? "";
  const caso = cols[6] ?? "";
  const resultado = cols[7] ?? "";
  const rpc: GestaoRpcPresence = rpcRaw === "1 e 2" || rpcRaw === "2" ? rpcRaw : null;
  if (!id || method === undefined || !isCanalIa(canalIa) || rpc === null) {
    throw new Error(`Invalid RPC row for ${id}`);
  }
  if (!tarefa || !/^V\d{2}$/.test(caso) || !resultado) {
    throw new Error(`${id} is missing task, V case, or result.`);
  }
  return {
    kind: "rpc",
    id,
    method,
    path: "POST /agents/commands",
    executor,
    tarefa,
    caso,
    canalIa,
    rpc,
    resultado,
  };
};

export const parseApiMarkdown = (markdown: string): ParsedApiMap => {
  const executors = parseExecutorMap(markdown);
  const http: GestaoOperacaoHttp[] = [];
  const rpc: GestaoOperacaoRpc[] = [];
  for (const line of markdown.split("\n")) {
    const cols = cells(line);
    const id = cols[0] ?? "";
    if (!/^H\d{3}$/.test(id) && !/^R\d{3}$/.test(id)) {
      continue;
    }
    const executor = executors.get(id) ?? "";
    if (id.startsWith("R")) {
      rpc.push(parseRpc(cols, executor));
    } else {
      http.push(parseHttp(cols, executor));
    }
  }
  return { http, rpc };
};

export const assertInventoryInvariants = (parsed: ParsedApiMap): void => {
  const ids = [...parsed.http, ...parsed.rpc].map((row) => row.id);
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      throw new Error(`Duplicate inventory ID ${id}`);
    }
    seen.add(id);
  }
  const missingExecutor = [...parsed.http, ...parsed.rpc].filter((row) => !row.executor);
  if (missingExecutor.length > 0) {
    throw new Error(
      `Operations without executor: ${missingExecutor.map((row) => row.id).join(", ")}`,
    );
  }
  const missingMethod = parsed.http.filter((row) => !row.method || !row.path);
  if (missingMethod.length > 0) {
    throw new Error(
      `HTTP rows without method/path: ${missingMethod.map((row) => row.id).join(", ")}`,
    );
  }
};
