import { it, expect } from "vitest";
import { fixedInsert, parseFixedInsert } from "./fixed-insert";
import type { OperationTraining } from "../../../src/domain/persona-v2/operation-training";
const publication = (): OperationTraining => ({
  approval: "human",
  sourceId: "a",
  purpose: "Fixture",
  tables: [],
  rules: [],
  dialect: "postgres",
  maxAffectedRows: 2,
  timeoutMs: 1000,
  mode: "somente_parametros",
  indirectEffects: "Nenhum",
  reconciliation: "Marcador",
  parameters: [
    { name: "id", type: "integer", nullable: false, meaning: "ID" },
    { name: "note", type: "string", nullable: true, meaning: "Nota" },
  ],
  steps: [
    {
      id: "item",
      effect: "insert",
      table: "items",
      rows: { min: 1, max: 1 },
      where: [],
      outputs: [],
      values: [
        { column: "id", binding: { kind: "input", name: "id" } },
        { column: "note", binding: { kind: "input", name: "note" } },
      ],
    },
  ],
});
it("R016 preenche apenas valores tipados preservando precisão, nulo e texto", () => {
  const model = publication();
  expect(parseFixedInsert(model, '{"id":"9223372036854775807","note":null}')).toEqual({
    id: { type: "integer", value: "9223372036854775807" },
    note: { type: "null", value: null },
  });
  expect(parseFixedInsert(model, JSON.stringify({ id: "10", note: 'a: "b"' })).note?.value).toBe(
    'a: "b"',
  );
});
it.each([
  '[{"id":"1","note":null}]',
  '{"id":"1"}',
  '{"id":"1","note":null,"sql":"test"}',
  '{"id":"1","\\u0069d":"2","note":null}',
  '{"id":1,"note":null}',
  '{"id":"9223372036854775808","note":null}',
  '{"id":"1","note":"a\\nb"}',
  '{"id":"1","note":[]}',
  JSON.stringify({ id: "1", note: "é".repeat(33000) }),
])("R016 rejeita o objeto inteiro sem expor dados, caso %#", (raw) => {
  expect(() => parseFixedInsert(publication(), raw)).toThrow(/^Use um objeto JSON/);
});
it("R016 exige aprovação humana e etapas fixas de inserção sem SQL adaptável", () => {
  const t = publication();
  expect(fixedInsert({ ...t, approval: "automatic" })).toBe(false);
  expect(fixedInsert({ ...t, mode: "sql_adaptavel" })).toBe(false);
  const step = t.steps[0];
  expect(fixedInsert({ ...t, steps: [step, { ...step, effect: "update" }] })).toBe(false);
  expect(fixedInsert({ ...t, steps: [{ ...step, rows: { min: 1, max: 2 } }] })).toBe(false);
  expect(fixedInsert({ ...t, steps: [{ ...step, values: [] }] })).toBe(false);
});
