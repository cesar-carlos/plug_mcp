import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { expect, it } from "vitest";

const bash =
  process.platform === "win32"
    ? ([process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
        .map((root) => `${root}/Git/bin/bash.exe`)
        .find(existsSync) ?? "bash")
    : "bash";

interface Step {
  id?: string;
  name: string;
  if?: string;
  run?: string;
}
interface Job {
  needs?: string;
  if: string;
  steps: Step[];
  outputs?: { retry: string };
}
const workflow = parse(readFileSync(".github/workflows/deploy.yml", "utf8")) as {
  jobs: { publish: Job; publish_retry: Job; publish_last: Job };
};
const { publish, publish_retry: retry, publish_last: last } = workflow.jobs;
const send = publish.steps.find((step) => step.id === "deploy")!;

it("descarta apenas os dois arquivos de transporte do runner mesmo em falha", () => {
  const clean = publish.steps.find((step) => step.id === "clean-transport")!;
  expect(clean?.if).toBe("always() && steps.gate.outputs.publish == 'true'");
  expect(publish.steps.indexOf(clean)).toBeGreaterThan(publish.steps.indexOf(send));
  const root = mkdtempSync(join(tmpdir(), "runner-transport-"));
  try {
    const dir = join(root, "tested-image");
    mkdirSync(dir);
    for (const name of ["image.tar", "image-proof.json", "private"])
      writeFileSync(join(dir, name), "test");
    writeFileSync(join(root, "image.tar"), "keep");
    const run = () =>
      spawnSync(bash, ["-c", clean.run!], {
        env: { ...process.env, RUNNER_TEMP: root.replaceAll("\\", "/") },
      }).status;
    expect(run()).toBe(0);
    expect(readdirSync(dir)).toEqual(["private"]);
    expect(readFileSync(join(root, "image.tar"), "utf8")).toBe("keep");
    rmSync(join(dir, "private"));
    expect(run()).toBe(0);
    expect(existsSync(dir)).toBe(false);
    expect(run()).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Run the actual shell steps with a local SSH double. Never use a real key or network.
function attempt(job: string, failure: string | string[], upload = false) {
  const dir = mkdtempSync(join(tmpdir(), "mcp-ssh-"));
  const read = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
  try {
    const image = join(dir, "tested-image");
    mkdirSync(image);
    writeFileSync(join(image, "image.tar"), "synthetic");
    writeFileSync(
      join(image, "image-proof.json"),
      JSON.stringify({ imageId: "mock-id", archiveSha256: "mock-hash" }),
    );
    const body = upload ? send.run : readFileSync("scripts/connect-test-deploy.sh", "utf8");
    const script = `set -eu
export RUNNER_TEMP=$(cd "$FIXTURE" && pwd)
export GITHUB_OUTPUT="$RUNNER_TEMP/output"
sleep() { echo "$1" >> "$RUNNER_TEMP/waits"; }
index=0
ssh() {
  echo "$*" >> "$RUNNER_TEMP/calls"
  if [[ $* == *deploy-test* ]]; then
    cat > "$RUNNER_TEMP/upload"
    echo 'connection lost after send' >&2
    return 255
  fi
  index=$((index+1))
  local key=RESPONSE_$index
  local diagnostic=\${!key-$FAILURE}
  if [[ $diagnostic == socket ]]; then
    : > "$RUNNER_TEMP/mcp.sock"
    diagnostic="ssh: connect to host host.fixture port 22: Connection timed out"
  fi
  if [[ -n $diagnostic ]]; then printf '%s\\n' "$diagnostic" >&2; return 255; fi
  return 0
}
${body}`;
    const result = spawnSync(bash, ["-c", script.replaceAll("\r\n", "\n")], {
      encoding: "utf8",
      timeout: 10000,
      env: {
        ...process.env,
        FIXTURE: dir.replaceAll("\\", "/"),
        GITHUB_JOB: job,
        FAILURE: typeof failure === "string" ? failure : "",
        ...(Array.isArray(failure)
          ? Object.fromEntries(failure.map((reason, i) => [`RESPONSE_${i + 1}`, reason]))
          : {}),
        DEPLOY_HOST: "host.fixture",
        DEPLOY_USER: "service",
        DEPLOY_SSH_KEY: "private-fixture",
        DEPLOY_HOST_KEY: "host-pin",
        SHA: "revision",
      },
    });
    expect(result.error).toBeUndefined();
    expect(result.stdout + result.stderr).not.toMatch(/private-fixture|host-pin|host\.fixture/);
    expect(readdirSync(dir).filter((name) => name.startsWith("mcp-ssh."))).toEqual([]);
    return {
      status: result.status,
      log: result.stdout,
      output: read("output").trim(),
      calls: read("calls").trim(),
      waits: read("waits").trim(),
      sent: read("upload"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("autentica sem comando, com destino fixado e limites de conexão", () => {
  const result = attempt("publish", "");
  expect(result).toMatchObject({ status: 0, output: "ready=true", sent: "" });
  for (const option of [
    "-fNTM",
    "StrictHostKeyChecking=yes",
    "UserKnownHostsFile=",
    "IdentitiesOnly=yes",
    "BatchMode=yes",
    "ConnectTimeout=12",
    "ConnectionAttempts=1",
  ])
    expect(result.calls).toContain(option);
  expect(result.calls).not.toContain("deploy-test");
  expect(result.calls.split("\n")).toHaveLength(1);
  expect(result.waits).toBe("");
});
const timeout = "ssh: connect to host host.fixture port 22: Connection timed out\r";
it("não troca de executor se houver um socket após o último erro", () => {
  const result = attempt("publish", [timeout, timeout, "socket"]);
  expect(result).toMatchObject({ status: 1, output: "", sent: "" });
  expect(result.log).toContain("Unexpected SSH control socket");
});
it("recupera dois timeouts no próprio executor antes de solicitar outro job", () => {
  const result = attempt("publish", [timeout, timeout, ""]);
  expect(result).toMatchObject({ status: 0, output: "ready=true", waits: "1\n3", sent: "" });
  expect(result.calls.split("\n")).toHaveLength(3);
  expect(result.calls).not.toContain("deploy-test");
  expect(result.log).toContain("reason=timeout");
  expect(result.log).toMatch(/attempt=3 .*elapsed=\d+s/);
});
it.each([
  "Host key verification failed.",
  "Permission denied (publickey).",
  "Connection reset by peer",
  "Connection timed out during banner exchange",
])("interrompe se o diagnóstico mudar para %s após timeout", (reason) => {
  const result = attempt("publish", [timeout, reason, ""]);
  expect(result).toMatchObject({ status: 1, output: "", waits: "1", sent: "" });
  expect(result.calls.split("\n")).toHaveLength(2);
});
it("limita o failover a duas trocas de runner antes do envio", () => {
  const error = "ssh: connect to host host.fixture port 22: Connection timed out\r";
  for (const job of ["publish", "publish_retry"]) {
    const result = attempt(job, error);
    expect(result).toMatchObject({ status: 0, output: "retry=true", sent: "", waits: "1\n3" });
    expect(result.calls.split("\n")).toHaveLength(3);
  }
  expect(attempt("publish_last", error)).toMatchObject({ status: 1, output: "", sent: "" });
});
it.each([
  "Connection timed out",
  "Connection refused\r",
  "Network is unreachable\r",
  "No route to host\r",
])("reconhece o diagnóstico isolado do OpenSSH com LF ou CRLF (%j)", (reason) => {
  expect(attempt("publish", `ssh: connect to host host.fixture port 22: ${reason}`)).toMatchObject({
    status: 0,
    output: "retry=true",
    sent: "",
  });
});
it.each([
  ["Host key verification failed.\r", "SSH host key verification failed"],
  ["service@host.fixture: Permission denied (publickey).\r", "SSH authentication denied"],
])("interrompe com diagnóstico sanitizado em %j", (failure, message) => {
  expect(attempt("publish", failure)).toMatchObject({
    status: 1,
    output: "",
    sent: "",
    log: expect.stringContaining(message),
  });
});
it.each([
  "ssh: connect to host host.fixture port 22: Connection timed out\nPermission denied (publickey).",
  "ssh: connect to host host.fixture port 2222: Connection timed out\r",
  "ssh: connect to host other.fixture port 22: Connection timed out\r",
  "Connection reset by peer",
])("não deduz timeout do status 255 em %j", (failure) => {
  expect(attempt("publish", failure)).toMatchObject({ status: 1, output: "", sent: "" });
});
it("uma queda durante o envio não reconecta nem repete o comando", () => {
  const result = attempt("publish", "", true);
  expect(result).toMatchObject({ status: 255, output: "", sent: "synthetic" });
  expect(result.calls.split("\n")).toHaveLength(1);
  expect(result.calls).toContain("ProxyCommand=false");
  expect(result.calls).toContain("deploy-test revision mock-id mock-hash");
});
it("confere o arquivo antes do Docker e a imagem carregada antes do SSH", () => {
  const connect = publish.steps.findIndex((s) => s.id === "connect");
  const verification = publish.steps[connect - 1]!.run!;
  expect(
    verification
      .split("\n")
      .filter((line) => /^(node|docker) /.test(line.trim()))
      .map((line) => line.trim()),
  ).toEqual([
    'node scripts/check-persona-test-deploy.mjs verify "$RUNNER_TEMP/tested-image" "$SHA"',
    'docker load --input "$RUNNER_TEMP/tested-image/image.tar"',
    'node scripts/tested-image.mjs verify-loaded "$RUNNER_TEMP/tested-image" se7e-test-server',
  ]);
  const dir = mkdtempSync(join(tmpdir(), "mcp-archive-"));
  const revision = "a".repeat(40);
  const archive = join(dir, "image.tar");
  const check = () =>
    spawnSync(
      process.execPath,
      ["scripts/check-persona-test-deploy.mjs", "verify", dir, revision],
      { env: { ...process.env, GITHUB_OUTPUT: join(dir, "output") } },
    ).status;
  try {
    writeFileSync(archive, "good");
    writeFileSync(
      join(dir, "image-proof.json"),
      JSON.stringify({
        schemaVersion: 1,
        revision,
        runtime: "persona-v2-test-server",
        platform: "linux/amd64",
        imageId: "sha256:" + "b".repeat(64),
        archiveBytes: 4,
        archiveSha256: createHash("sha256").update("good").digest("hex"),
      }),
    );
    expect(check()).toBe(0);
    writeFileSync(archive, "evil");
    expect(check()).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("encadeia apenas falhas anteriores ao envio e revalida a origem em cada runner", () => {
  expect(retry.needs).toBe("publish");
  expect(last.needs).toBe("publish_retry");
  for (const job of [retry, last]) {
    expect(job.if).toBe(
      `needs.${job.needs}.result == 'success' && needs.${job.needs}.outputs.retry == 'true'`,
    );
    expect(job.steps).toEqual(publish.steps);
  }
  for (const job of [publish, retry])
    expect(job.outputs?.retry).toBe("${{ steps.connect.outputs.retry }}");
  expect(last.outputs).toBeUndefined();
  const connect = publish.steps.findIndex((s) => s.id === "connect");
  expect(publish.steps[connect]?.run).toBe("bash scripts/connect-test-deploy.sh");
  expect(publish.steps[connect - 1]?.run).toContain("verify-loaded");
  expect(publish.steps.indexOf(send)).toBeGreaterThan(connect);
  expect(send.if).toContain("steps.connect.outputs.ready == 'true'");
  expect(publish.steps.at(-1)?.if).toBe("always() && steps.connect.outputs.retry != 'true'");
});
