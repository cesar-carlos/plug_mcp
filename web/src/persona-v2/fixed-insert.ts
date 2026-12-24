import {
  operationScalarSchema,
  type OperationTraining,
} from "../../../src/domain/persona-v2/operation-training";
import type { TypedScalar } from "../../../src/domain/persona-v2/operation";

export function fixedInsert(t: OperationTraining): boolean {
  if (!Array.isArray(t.parameters) || !Array.isArray(t.steps)) return false;
  const names = new Set(t.parameters.map((p) => p.name));
  const bound = new Set<string>();
  if (
    !names.size ||
    names.size !== t.parameters.length ||
    t.mode !== "somente_parametros" ||
    t.approval !== "human" ||
    t.steps.length === 0 ||
    t.steps.length > 32 ||
    t.steps.length > t.maxAffectedRows ||
    ["__proto__", "constructor", "prototype"].some((name) => names.has(name))
  )
    return false;
  for (const step of t.steps) {
    if (
      step.effect !== "insert" ||
      step.rows.min !== 1 ||
      step.rows.max !== 1 ||
      !step.values.length ||
      step.where.length ||
      step.adaptiveFilters?.length
    )
      return false;
    for (const { binding } of step.values) {
      if (binding.kind === "operation_id") continue;
      if (binding.kind !== "input" || !names.has(binding.name)) return false;
      bound.add(binding.name);
    }
  }
  return bound.size === names.size;
}
export const MAX_IMPORT_BYTES = 65536;
// JSON.parse silently overwrites duplicate names. In a flat object every colon
// outside strings denotes one field, including keys spelled with Unicode escapes.
function fields(text: string): number {
  let count = 0,
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === "\\") i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ":") count++;
  }
  return count;
}

export function parseFixedInsert(t: OperationTraining, raw: string): Record<string, TypedScalar> {
  const denied = () =>
    new Error(
      "Use um objeto JSON com os parâmetros exatos da operação. Confira nomes, tipos e valores.",
    );
  if (!fixedInsert(t) || new TextEncoder().encode(raw).length > MAX_IMPORT_BYTES) throw denied();
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw denied();
  }
  if (
    !decoded ||
    typeof decoded !== "object" ||
    Array.isArray(decoded) ||
    Object.keys(decoded).length !== t.parameters.length ||
    fields(raw) !== t.parameters.length
  )
    throw denied();
  const result: Record<string, TypedScalar> = {};
  for (const p of t.parameters) {
    if (!Object.hasOwn(decoded, p.name)) throw denied();
    const value = (decoded as Record<string, unknown>)[p.name];
    if (typeof value === "string" && /[\r\n]/.test(value)) throw denied();
    const scalar = operationScalarSchema.safeParse({
      type: value === null && p.nullable ? "null" : p.type,
      value,
    });
    if (!scalar.success) throw denied();
    result[p.name] = scalar.data;
  }
  return result;
}
