import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import {
  GESTAO_I02_HUB_CHECKOUT_ENV,
  GESTAO_I02_HUB_ORIGIN,
  GESTAO_I02_PORTS,
} from "./resources.js";

export interface GestaoI02HubProcess {
  readonly origin: string;
  readonly port: number;
  readonly checkout: string;
  close(): Promise<void>;
}

const mcpRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export const gestaoI02HubCheckout = (): string => {
  const fromEnv = process.env[GESTAO_I02_HUB_CHECKOUT_ENV]?.trim();
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return fromEnv;
  }
  return path.resolve(mcpRoot, "..", "plug_server");
};

const waitForExit = (
  child: ChildProcessByStdio<null, Readable, Readable>,
  timeoutMs: number,
): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Tempo esgotado à espera da saída do hub I02."));
    }, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });

export const spawnGestaoI02Hub = async (
  management = false,
  globalAdmin = false,
): Promise<GestaoI02HubProcess> => {
  const port = globalAdmin ? 5478 : GESTAO_I02_PORTS.hub;
  const checkout = gestaoI02HubCheckout();
  const tsxCli = path.join(checkout, "node_modules", "tsx", "dist", "cli.mjs");
  const childScript = path.join(checkout, "tests", "integration", "helpers", "gestao_i02_child.ts");
  if (!existsSync(tsxCli) || !existsSync(childScript)) {
    throw new Error(
      `Hub I02 isolado ausente em ${checkout}. Defina ${GESTAO_I02_HUB_CHECKOUT_ENV} para o checkout do hub com o contrato de gestão.`,
    );
  }
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const child = spawn(process.execPath, [tsxCli, childScript], {
    cwd: checkout,
    env: {
      ...process.env,
      NODE_ENV: "test",
      MCP_MANAGEMENT_ENABLED: String(management),
      MCP_MANAGEMENT_ORIGINS: management ? "https://mcp.fixture.test" : "",
      CONTAINER_PERSISTENCE_MODE: "memory",
      CONTAINER_EMAIL_SENDER_MODE: "noop",
      GESTAO_I02_HUB_PORT: String(port),
      GESTAO_I02_SEED_ADMIN: String(globalAdmin),
      DATABASE_URL:
        databaseUrl !== undefined && databaseUrl.length > 0
          ? databaseUrl
          : "postgres://i02:i02@127.0.0.1:5432/gestao_i02_hub_unused_test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdoutBuffer = "";
  let stderrBuffer = "";
  const origin = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(
        new Error(
          `Tempo esgotado à espera do hub I02.\nstdout:\n${stdoutBuffer}\nstderr:\n${stderrBuffer}`,
        ),
      );
    }, 30_000);
    const cleanup = (): void => {
      clearTimeout(timeout);
      child.stdout.off("data", onStdout);
      child.stderr.off("data", onStderr);
      child.off("exit", onExit);
    };
    const onStdout = (chunk: Buffer): void => {
      const text = chunk.toString("utf8");
      stdoutBuffer += text;
      const marker = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith("TEST_SERVER_READY "));
      if (!marker) {
        return;
      }
      cleanup();
      resolve(marker.slice("TEST_SERVER_READY ".length).trim());
    };
    const onStderr = (chunk: Buffer): void => {
      stderrBuffer += chunk.toString("utf8");
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      cleanup();
      reject(
        new Error(
          `Hub I02 saiu no bootstrap (code=${code ?? "null"}, signal=${signal ?? "null"}).\nstdout:\n${stdoutBuffer}\nstderr:\n${stderrBuffer}`,
        ),
      );
    };
    child.stdout.on("data", onStdout);
    child.stderr.on("data", onStderr);
    child.once("exit", onExit);
  });
  return {
    origin: origin.length > 0 ? origin : GESTAO_I02_HUB_ORIGIN,
    port,
    checkout,
    close: async () => {
      if (child.killed || child.exitCode !== null) {
        return;
      }
      child.kill("SIGTERM");
      await waitForExit(child, 10_000);
    },
  };
};
