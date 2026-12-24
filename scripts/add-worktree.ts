import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export function worktreePath(commonDir: string, name: string): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) {
    throw new Error("Use um nome simples com letras, números, hífen ou sublinhado.");
  }
  const main = dirname(commonDir);
  return join(dirname(main), "plug_worktrees", basename(main), name);
}

if (import.meta.main) {
  const [name, ref = "HEAD", ...extra] = process.argv.slice(2);
  if (!name || extra.length || ref.startsWith("-")) {
    throw new Error("Uso: npm run worktree:add -- nome [ref]");
  }
  const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" });
  const target = worktreePath(realpathSync(common.trim()), name);
  execFileSync("git", ["worktree", "add", "--detach", "--", target, ref], { stdio: "inherit" });
}
