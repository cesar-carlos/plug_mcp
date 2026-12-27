import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assertPrimary, assertInactiveBridge, switchTraffic } from "./persona-traffic.mjs";
import { retainDeployments } from "./retain-deployments.mjs";
import { verifyLoadedIdentity } from "./tested-image-identity.mjs";
import {
  verifyPersonaDeployment,
  dockerRead,
  observationFailure,
} from "./verify-persona-deployment.mjs";

function start(run, compose, ...services) {
  run([
    ...compose,
    "up",
    "--detach",
    "--no-deps",
    "--no-build",
    "--pull",
    "never",
    "--wait",
    "--wait-timeout",
    "120",
    ...services,
  ]);
}

function inspectServices(run, compose, ...services) {
  const ids = run([...compose, "ps", "--all", "--quiet", ...services]).trim();
  if (!ids) return [];
  const list = ids.split(/\s+/);
  if (!list.every((id) => /^[a-f0-9]{12,64}$/.test(id)))
    throw new Error("Invalid container identity.");
  const states = JSON.parse(run(["inspect", ...list]));
  if (!Array.isArray(states) || states.length !== list.length)
    throw new Error("Missing container state.");
  return states;
}

function stop(run, compose, ...services) {
  run([...compose, "stop", "--timeout", "30", ...services]);
  const states = inspectServices(run, compose, ...services);
  if (
    states.some(
      ({ State }) =>
        State?.Status !== "exited" || State.ExitCode !== 0 || State.OOMKilled !== false,
    )
  )
    throw new Error("Services did not stop cleanly.");
}

function expandIfApproved(run, compose, current, environment) {
  const server = current[0];
  // Releases predating this protocol have no permit. The new server will
  // still refuse to start if the database is missing a migration.
  if (server?.Config?.Labels?.["io.se7e.online-schema"] !== "1") return;
  if (
    current.length !== 1 ||
    server.Name !== "/se7e-persona-v2-test-server-1" ||
    server.State?.Health?.Status !== "healthy" ||
    !/^[a-f0-9]{64}$/.test(server.Id)
  )
    throw Error("Active server not confirmed.");
  const permit = run([
    "exec",
    server.Id,
    "node",
    "dist/infrastructure/persistence/persona-v2/online-migration.js",
    "plan",
  ]).trim();
  if (permit === "none") return;
  if (!/^[a-f0-9]{64}$/.test(permit)) throw Error("Invalid expansion permit.");
  const workers = inspectServices(run, compose, "worker");
  const worker = workers[0];
  if (
    workers.length !== 1 ||
    worker.Image !== server.Image ||
    worker.State?.Health?.Status !== "healthy" ||
    !environment.DATABASE_URL ||
    ![server, worker].every(
      (item) =>
        item.Config?.Env?.includes("DATABASE_URL=" + environment.DATABASE_URL) &&
        item.Config.Env.includes("PERSONA_V2_DEPLOYMENT=test-server"),
    )
  )
    throw Error("The running release must match the expansion target.");
  console.log("Checking the active release's approved database expansion.");
  const outcome = run([
    ...compose,
    "--profile",
    "maintenance",
    "run",
    "--rm",
    "--no-deps",
    "--pull",
    "never",
    "--env",
    "PERSONA_V2_EXPANSION=" + permit,
    "migrate",
    "expand",
  ]).trim();
  if (!["unchanged", "ddl", "index", "copy"].includes(outcome))
    throw Error("Expansion status unknown.");
  console.log("Database expansion: " + outcome);
}

export async function runTestDeployment({
  revision,
  imageId,
  envFile,
  run,
  observe,
  traffic = { assertPrimary, assertInactiveBridge, switchTraffic },
}) {
  if (
    !/^[a-f0-9]{40}$/.test(revision) ||
    !/^sha256:[a-f0-9]{64}$/.test(imageId) ||
    !envFile.startsWith("/")
  )
    throw new Error("Invalid deployment identity.");
  const images = JSON.parse(run(["image", "inspect", imageId]));
  const image = images[0];
  if (
    images.length !== 1 ||
    image.Id !== imageId ||
    image.Os !== "linux" ||
    image.Architecture !== "amd64" ||
    image.Config?.Entrypoint?.join(" ") !== "./docker-entrypoint-persona-v2.sh" ||
    image.Config.Labels?.["io.se7e.runtime"] !== "persona-v2-test-server" ||
    !image.Config.Env?.includes(`GIT_SHA=${revision}`)
  )
    throw new Error("Loaded image differs from verified test image.");
  const compose = [
    "compose",
    "--project-name",
    "se7e-persona-v2-test",
    "--env-file",
    envFile,
    "-f",
    "docker-compose.persona-v2.test.yml",
  ];
  // Read only the explicit destination setting. Never print resolved configuration:
  // it contains credentials. Invalid settings fail before any service is stopped.
  const configuration = JSON.parse(run([...compose, "config", "--format", "json"]));
  const pdfSetting = configuration.services?.server?.environment?.PERSONA_V2_PDF_ENABLED;
  if (pdfSetting !== "true" && pdfSetting !== "false")
    throw new Error("Invalid PDF deployment setting.");
  const pdfEnabled = pdfSetting === "true";
  if (pdfEnabled) compose.push("-f", "docker-compose.persona-v2.pdf.yml");
  run([...compose, "config", "--quiet"]);
  run([
    ...compose,
    "--profile",
    "maintenance",
    "run",
    "--rm",
    "--no-deps",
    "--pull",
    "never",
    "check",
  ]);
  traffic.assertInactiveBridge();
  const current = inspectServices(run, compose, "server");
  const online = current.some(({ State }) => State?.Status !== "exited");
  const bridge = [...compose, "-f", "docker-compose.persona-v2.bridge.yml"];
  bridge[2] += "-bridge";
  const temporary = (args) => run(args, { PERSONA_V2_TEST_LOCAL_PORT: "3336" });
  if (online) {
    const { ports, environment } = configuration.services.server;
    traffic.assertPrimary(ports[0].published, environment.PUBLIC_BASE_URL);
    expandIfApproved(run, compose, current, environment);
    traffic.assertPrimary(ports[0].published, environment.PUBLIC_BASE_URL);
    if (pdfEnabled) start(temporary, bridge, "pdf-renderer");
    start(temporary, bridge, "server");
    const serving = inspectServices(temporary, bridge, "server");
    if (
      serving.length !== 1 ||
      serving[0].Image !== imageId ||
      serving[0].State?.Health?.Status !== "healthy" ||
      serving[0].NetworkSettings?.Ports?.["3333/tcp"]?.[0]?.HostIp !== "127.0.0.1" ||
      serving[0].NetworkSettings.Ports["3333/tcp"][0].HostPort !== "3336"
    )
      throw Error("Unexpected MCP bridge identity.");
    traffic.switchTraffic("bridge");
  }
  stop(run, compose, "server", "worker");
  if (!online) {
    run([
      ...compose,
      "--profile",
      "maintenance",
      "run",
      "--rm",
      "--no-deps",
      "--pull",
      "never",
      "migrate",
    ]);
  }
  if (pdfEnabled) start(run, compose, "pdf-renderer");
  start(run, compose, "server", "worker");
  const result = await observe();
  if (online) {
    traffic.switchTraffic("primary");
    const services = pdfEnabled ? ["server", "pdf-renderer"] : ["server"];
    stop(temporary, bridge, ...services);
    temporary([...bridge, "rm", "--force", ...services]);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [revision, imageId, hash, archive, envFile, ...extra] = process.argv.slice(2);
    if (process.platform !== "linux" || extra.length || !/^[a-f0-9]{64}$/.test(hash ?? ""))
      throw new Error("Invalid arguments.");
    const stat = lstatSync(archive);
    const settings = lstatSync(envFile);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size <= 0 ||
      stat.size > 16 * 1024 ** 3 ||
      !settings.isFile() ||
      settings.isSymbolicLink() ||
      (settings.mode & 0o077) !== 0 ||
      settings.uid !== process.getuid()
    )
      throw new Error("Private deployment files required.");
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(archive)) digest.update(chunk);
    if (digest.digest("hex") !== hash) throw new Error("Archive changed in transit.");
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, PERSONA_V2_TEST_IMAGE: imageId };
    const run = (args, overrides) =>
      execFileSync("docker", args, {
        env: { ...env, ...overrides },
        encoding: "utf8",
        stdio: "pipe",
        timeout: 300000,
        maxBuffer: 8 * 1024 * 1024,
      });
    run(["load", "--input", archive]);
    // CI uses this fixed export tag. Prove its immutable identity from the verified
    // archive when Docker's config/OCI representation differs on the target host.
    const [loaded] = JSON.parse(run(["image", "inspect", "se7e-test-server"]));
    verifyLoadedIdentity(imageId, { imageId: loaded.Id, descriptor: loaded.Descriptor }, (id) =>
      execFileSync("tar", ["-xOf", archive, `blobs/sha256/${id.slice(7)}`], {
        stdio: "pipe",
        maxBuffer: 65536,
        timeout: 30000,
      }),
    );
    env.PERSONA_V2_TEST_IMAGE = loaded.Id;
    const result = await runTestDeployment({
      revision,
      imageId: loaded.Id,
      envFile,
      run,
      observe: async () =>
        await verifyPersonaDeployment({ revision, imageId: loaded.Id, run: dockerRead }),
    });
    console.log(JSON.stringify(result));
    try {
      retainDeployments(revision, loaded.Id, run, hash);
    } catch {
      console.warn(
        "::warning::MCP retention failed. Inspect private release history before rollback.",
      );
    }
    console.log(`Persona-v2 test server ready at revision ${revision}; no client release granted.`);
  } catch (error) {
    console.error(JSON.stringify(observationFailure(error)));
    console.error(
      "Test deployment interrupted. Inspect service state and private configuration; no retry or rollback was attempted.",
    );
    process.exitCode = 1;
  }
}
