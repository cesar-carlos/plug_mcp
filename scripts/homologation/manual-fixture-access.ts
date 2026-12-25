import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fixtureEnvironment } from "./fixture-environment.js";

/** Windows mode bits do not establish privacy; confirm the actual inherited ACL. */
export function assertManualFixtureAccess(root: string): void {
  if (process.platform !== "win32") throw new Error("A sessão manual exige Windows.");
  const inspect = (shell: string) =>
    spawnSync(
      shell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        fileURLToPath(new URL("./assert-manual-fixture-access.ps1", import.meta.url)),
        "-Root",
        root,
      ],
      {
        env: fixtureEnvironment(process.env),
        windowsHide: true,
        timeout: 15000,
        stdio: "pipe",
      },
    );
  const result = inspect("pwsh");
  // Only a missing executable permits fallback. Never retry a denied ACL check.
  const missing = result.error && "code" in result.error && result.error.code === "ENOENT";
  const checked = missing ? inspect("powershell.exe") : result;
  if (checked.error || checked.status !== 0) {
    throw new Error(
      "Pasta de fixture sem proteção privada comprovada; nenhum serviço manual foi iniciado.",
    );
  }
}
