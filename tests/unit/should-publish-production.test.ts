import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const script = "scripts/should-publish-production.sh";

// System32 bash.exe only launches WSL and does not execute this script.
const bashPath = (): string => {
  if (process.platform !== "win32") return "bash";
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(
    (root): root is string => root !== undefined && root.length > 0,
  );
  const installed = roots
    .flatMap((root) => [`${root}\\Git\\bin\\bash.exe`, `${root}\\Git\\usr\\bin\\bash.exe`])
    .find((candidate) => existsSync(candidate));
  return installed ?? "bash";
};

const publishes = (files: string): boolean => {
  try {
    execFileSync(bashPath(), [script], { input: files, stdio: ["pipe", "pipe", "pipe"] });
    return true;
  } catch {
    return false;
  }
};

describe("publicação de produção", () => {
  it("publica mudanças isoladas na verificação pós-deploy, incluindo PDF", () => {
    expect(publishes("scripts/retain-deployments.mjs\n")).toBe(true);
    expect(publishes("scripts/persona-traffic.mjs\n")).toBe(true);
    expect(publishes("scripts/mcp-traffic.conf\n")).toBe(true);
    expect(publishes("scripts/verify-persona-deployment.mjs\n")).toBe(true);
    expect(publishes("tests/unit/persona-v2/deployment-observation.test.ts\n")).toBe(false);
  });
  it("publica quando o commit altera o runtime", () => {
    expect(publishes("README.md\nsrc/main.ts\n")).toBe(true);
    expect(publishes("drizzle/0035_exemplo.sql\n")).toBe(true);
    expect(publishes("docs/mcp/error-mapping.md\n")).toBe(true);
    expect(publishes("Dockerfile\n")).toBe(true);
    expect(publishes("migrations/persona-v2/0001_baseline.sql\n")).toBe(true);
    expect(publishes("contracts/persona-v2-release.json\n")).toBe(true);
    expect(publishes("scripts/persona-release-evidence.mjs\n")).toBe(true);
    expect(publishes("docker-compose.persona-v2.production.yml\n")).toBe(true);
    expect(publishes("scripts/check-persona-production-config.ts\n")).toBe(true);
    expect(publishes("scripts/persona-production.ts\n")).toBe(true);
    expect(publishes("docker-entrypoint-persona-v2.sh\n")).toBe(true);
    expect(publishes("scripts/pending-test-deployment.mjs\n")).toBe(true);
    expect(publishes("scripts/connect-test-deploy.sh\n")).toBe(true);
    expect(publishes("scripts/should-publish-production.sh\n")).toBe(true);
  });

  it("ignora documentação que fica fora da imagem", () => {
    expect(publishes("README.md\nCHANGELOG.md\ndocs/product/objective.md\n")).toBe(false);
    expect(publishes("")).toBe(false);
  });
});
