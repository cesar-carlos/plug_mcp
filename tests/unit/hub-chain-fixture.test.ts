import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";
import { expect, it } from "vitest";
import { requireHubFixture } from "../../scripts/homologation/hub-fixture.js";

const check = (root: string) => {
  const result = spawnSync(
    "pwsh",
    ["-NoProfile", "-NonInteractive", "-File", "scripts/homologation/assert-chain-hub.ps1", root],
    { encoding: "utf8" },
  );
  if (result.error)
    throw new Error("Verifique se o PowerShell 7 (pwsh) está no PATH.", { cause: result.error });
  return result;
};

it("exige o mesmo arquivo do Hub no TypeScript e no PowerShell antes de criar a sessão", () => {
  const root = mkdtempSync(join(tmpdir(), "mcp hub fixture "));
  const file = join(root, "tests", "fixtures", "homologation", "persona_chain_hub.cts");
  try {
    expect(() => requireHubFixture(root)).toThrow(
      "tests/fixtures/homologation/persona_chain_hub.cts",
    );
    const missing = check(root);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("persona_chain_hub.cts");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "throw new Error('must not execute during preflight');");
    expect(requireHubFixture(root)).toBe(file);
    expect(check(root).status).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const checkout = process.env.PLUG_SERVER_ROOT;
it.runIf(checkout)(
  "aceita o auxiliar histórico somente na revisão e com os bytes revisados, inclusive com CRLF",
  () => {
    const root = mkdtempSync(join(tmpdir(), "mcp historical hub "));
    const relative = "tool/homologation/persona_chain_hub.cts";
    const file = join(root, relative);
    try {
      execFileSync("git", [
        "clone",
        "--quiet",
        "--local",
        "--shared",
        "--no-checkout",
        "--",
        checkout!,
        root,
      ]);
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
      git("update-ref", "--no-deref", "HEAD", HUB_CONTRACT_REF);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, git("show", `${HUB_CONTRACT_REF}:${relative}`).replace(/\r?\n/g, "\r\n"));
      expect(requireHubFixture(root)).toBe(file);
      const verified = check(root);
      expect(verified.status, verified.stderr).toBe(0);
      git("update-ref", "--no-deref", "HEAD", HUB_CONTRACT_REF + "^");
      expect(() => requireHubFixture(root)).toThrow("verificado");
      git("update-ref", "--no-deref", "HEAD", HUB_CONTRACT_REF);
      writeFileSync(file, "// altered");
      expect(() => requireHubFixture(root)).toThrow("verificado");
      expect(check(root).status).not.toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  30000,
);

it.each([
  "scripts/homologation/manual-training.ts",
  "scripts/homologation/native-desktop.ts",
  "tests/homologation/persona-chain.test.ts",
])("valida o caminho antes de criar arquivos e usa o auxiliar na execução de %s", (path) => {
  const source = readFileSync(path, "utf8");
  const check = source.indexOf("const hubFixture = requireHubFixture(hubPath)");
  expect(check).toBeGreaterThan(0);
  expect(check).toBeLessThan(source.indexOf("mkdirSync(sessionRoot)"));
  expect(source).toMatch(/"node_modules\/tsx\/dist\/cli\.mjs"\),\s*hubFixture/);
});
