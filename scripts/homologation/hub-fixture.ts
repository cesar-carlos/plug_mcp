import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HUB_CONTRACT_REF } from "../../src/application/use-cases/shared/treinamento-base.js";

const relativePath = "tests/fixtures/homologation/persona_chain_hub.cts";
const historicalPath = "tool/homologation/persona_chain_hub.cts";
const historicalHash = "869ec038f32b7cde6deda103c19b05343c9d95bc47936a420ee16febaf1ddf48";

function isReviewedFixture(root: string, file: string): boolean {
  try {
    const revision = execFileSync("git", ["-C", root, "rev-parse", "--show-prefix", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (revision.trim() !== HUB_CONTRACT_REF) return false;
    const source = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
    return createHash("sha256").update(source).digest("hex") === historicalHash;
  } catch {
    return false;
  }
}

export function requireHubFixture(hubRoot: string): string {
  const file = join(hubRoot, relativePath);
  const current = lstatSync(file, { throwIfNoEntry: false });
  if (current?.isFile()) return file;
  const legacy = join(hubRoot, historicalPath);
  if (
    !current &&
    lstatSync(legacy, { throwIfNoEntry: false })?.isFile() &&
    isReviewedFixture(hubRoot, legacy)
  ) {
    return legacy;
  }
  throw new Error(
    `Auxiliar do plug_server ausente ou inválido: ${relativePath}. Caminho antigo permitido apenas na revisão ${HUB_CONTRACT_REF} com conteúdo verificado.`,
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  requireHubFixture(process.argv[2] ?? "");
}
