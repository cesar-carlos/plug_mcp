import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { personaEvaluationManifestSchema } from "../tests/evaluation/persona-v2-contract.js";
import { evaluatePersonaConsumer } from "../tests/evaluation/persona-v2-evaluator.js";

async function main(): Promise<void> {
  const [manifestPath, transportPath, adapterPath, judgePath, outputPath, ...extra] =
    process.argv.slice(2);
  if (
    process.env.PERSONA_AI_EVAL_ENABLED !== "true" ||
    extra.length ||
    !manifestPath ||
    !transportPath ||
    !adapterPath ||
    !judgePath ||
    !outputPath
  )
    throw new Error("Explicit operator configuration required");
  const bytes = await readFile(resolve(manifestPath));
  if (bytes.length > 4 * 1024 * 1024) throw new Error("Manifest too large");
  const manifest = personaEvaluationManifestSchema.parse(JSON.parse(bytes.toString("utf8")));
  // These are trusted operator modules. No remote module or model-produced code is loaded.
  const transport = (await import(pathToFileURL(resolve(transportPath)).href)) as {
    default: {
      openSession(
        id: string,
        candidate: typeof manifest.candidate,
      ): ReturnType<Parameters<typeof evaluatePersonaConsumer>[0]["openSession"]>;
    };
  };
  const adapter = (await import(pathToFileURL(resolve(adapterPath)).href)) as {
    default: Parameters<typeof evaluatePersonaConsumer>[0]["adapter"];
  };
  const judge = (await import(pathToFileURL(resolve(judgePath)).href)) as {
    default: Parameters<typeof evaluatePersonaConsumer>[0]["judge"];
  };
  const modules = [
    resolve(transportPath),
    resolve(adapterPath),
    resolve(judgePath),
    new URL("./evaluation/model-client.ts", import.meta.url),
    new URL("./evaluation/transport-rpc.ts", import.meta.url),
    ...(process.env.PERSONA_AI_EVAL_RECEIPT_PIPE === "true"
      ? [new URL("./evaluation/controller.ts", import.meta.url)]
      : []),
    new URL("../tests/evaluation/persona-v2-evaluator.ts", import.meta.url),
    new URL("../tests/evaluation/persona-v2-evidence.ts", import.meta.url),
    new URL("../tests/evaluation/persona-v2-contract.ts", import.meta.url),
  ];
  const configurationHash = createHash("sha256")
    .update(
      JSON.stringify([
        process.env.PERSONA_AI_EVAL_REVOCATION_PIPE === "true",
        process.env.PERSONA_AI_EVAL_RECEIPT_PIPE === "true",
        ...(await Promise.all(
          modules.map(async (file) =>
            createHash("sha256")
              .update(await readFile(file))
              .digest("hex"),
          ),
        )),
      ]),
    )
    .digest("hex");
  const report = {
    configurationHash,
    ...(await evaluatePersonaConsumer({
      ...manifest,
      adapter: adapter.default,
      judge: judge.default,
      openSession: (id) => transport.default.openSession(id, { ...manifest.candidate }),
    })),
  };
  await writeFile(resolve(outputPath), `${JSON.stringify(report, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  if (process.env.PERSONA_AI_SAVE_REPORT === "true") {
    const { saveOperatorReport } = await import("./evaluation/save-quality.js");
    await saveOperatorReport(report, manifest);
  }
  process.stdout.write(
    JSON.stringify({
      accepted: report.accepted,
      qualityMeasured: report.qualityMeasured,
      cases: report.results.length,
    }) + "\n",
  );
  if (!report.accepted) process.exitCode = 1;
}
void main().catch(() => {
  // Adapter/transport errors may contain model content or credentials.
  console.error(
    "Persona-v2 evaluation did not complete; inspect the private operator configuration.",
  );
  process.exitCode = 1;
});
