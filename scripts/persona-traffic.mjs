import { execFileSync } from "node:child_process";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";

const marker = "/etc/nginx/snippets/mcp-bridge.active";
const host = "mcp.se7esistemassinop.com.br";
const ports = { primary: "3335", bridge: "3336" };

function execute(command, args) {
  return execFileSync(command, args, { encoding: "utf8", stdio: "pipe", timeout: 6000 });
}

export function expectReady(response, route) {
  const [data, status] = response.trimEnd().split("\n");
  const body = JSON.parse(data);
  if (
    status !== (route ? "200 " + route : "200") ||
    body?.generation !== "persona-v2" ||
    body.ready !== true
  )
    throw Error("MCP route or readiness mismatch.");
}

function probe(route, proxy) {
  const target = proxy
    ? ["--resolve", host + ":443:127.0.0.1", "https://" + host + "/ready"]
    : ["http://127.0.0.1:" + ports[route] + "/ready"];
  const response = execute("curl", [
    "-q",
    "--noproxy",
    "*",
    "--silent",
    "--max-time",
    "5",
    "--write-out",
    "\n%{response_code} %header{x-mcp-route}",
    ...target,
  ]);
  expectReady(response, proxy ? route : undefined);
}

// The receiver holds the deployment lock. Never remove an active bridge on error.
export function assertInactiveBridge() {
  if (existsSync(marker)) throw Error("MCP bridge is still active.");
}

export function assertPrimary(port, origin) {
  if (port !== ports.primary || origin !== "https://" + host)
    throw Error("Inspect MCP routing before deployment.");
  probe("primary", true);
}

export function switchTraffic(next) {
  const old = next === "bridge" ? "primary" : "bridge";
  probe(next, false);
  probe(old, true);
  if (next === "bridge") writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
  else unlinkSync(marker);
  probe(next, true);
  console.log("MCP HTTPS ready via " + next);
  // Existing streams keep their original upstream. Never kill them on timeout.
  let quiet = 0;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const connections = execute("ss", [
      "-Hnt",
      "state",
      "established",
      "dst",
      "127.0.0.1",
      "dport",
      "=",
      ":" + ports[old],
    ]);
    quiet = connections.trim() ? 0 : quiet + 1;
    if (quiet >= 3) {
      probe(next, true);
      return;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  throw Error("MCP connections still draining.");
}
export function checkPublicRoute() {
  expectReady(
    execute("curl", [
      "-q",
      "--silent",
      "--max-time",
      "5",
      "--write-out",
      "\n%{response_code} %header{x-mcp-route}",
      "https://" + host + "/ready",
    ]),
    "primary",
  );
}
