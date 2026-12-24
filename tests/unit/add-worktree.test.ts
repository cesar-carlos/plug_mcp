import { resolve } from "node:path";
import { expect, it } from "vitest";
import { worktreePath } from "../../scripts/add-worktree.js";

const common = resolve("plug_mcp", ".git");

it("cria o destino ao lado do checkout principal do MCP", () => {
  expect(worktreePath(common, "check-123")).toBe(
    resolve("plug_worktrees", "plug_mcp", "check-123"),
  );
});

it.each(["", "..", "../plug_mcp/test-results", "a/b", "a\\b", "D:\\plug_mcp"])(
  "recusa um caminho como nome de worktree (%s)",
  (name) => {
    expect(() => worktreePath(common, name)).toThrow("nome simples");
  },
);
