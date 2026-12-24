import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { worktreePath } from "./add-worktree.js";
import {
  readMigrations,
  isManagementExpansion,
  approvedExpansion,
} from "../src/infrastructure/persistence/persona-v2/migration-package.js";

// Build an independent, reviewable transition release. Never reset or stage the
// primary checkout, never include the new application on the old schema.
const baseline = "b5b286a74f9d48b8deabcdd15fcef6f13b8814b9";
const [name, ...extra] = process.argv.slice(2);
if (!name || extra.length) throw Error("Informe o nome de um novo worktree de preparação.");
const files = readMigrations();
if (!isManagementExpansion(files)) throw Error("Pacote de gestão não revisado.");
const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" });
const target = worktreePath(realpathSync(common.trim()), name);
if (!process.env.npm_execpath) throw Error("Use npm run management:prepare.");
execFileSync(
  process.execPath,
  [process.env.npm_execpath, "run", "worktree:add", "--", name, baseline],
  { stdio: "inherit" },
);
const directory = join(target, "migrations", "persona-v2");
const stage = join(directory, "expand");
mkdirSync(stage);
for (const { filename } of files.slice(57))
  copyFileSync(join("migrations", "persona-v2", filename), join(stage, filename));
if (approvedExpansion(readMigrations(directory), directory).length !== files.length - 57)
  throw Error("Pacote de preparação inválido.");
for (const name of ["migration-package", "migrate", "online-migration"]) {
  const path = join("src", "infrastructure", "persistence", "persona-v2", name + ".ts");
  copyFileSync(path, join(target, path));
}
const regression = join("tests", "unit", "persona-v2", "management-expansion.test.ts");
copyFileSync(regression, join(target, regression));
process.stdout.write(target + "\n");
