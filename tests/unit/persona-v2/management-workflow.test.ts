import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
it("mantém o ensaio da transição 0060 ativo no CI de promoção", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  expect(workflow).toContain("hashFiles('migrations/persona-v2/0061_*.sql') == ''");
  expect(workflow).not.toContain("hashFiles('migrations/persona-v2/0060_*.sql') == ''");
  expect(workflow).toContain("npm run management:rehearse");
});
