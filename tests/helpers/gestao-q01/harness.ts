import { randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, unlink } from "node:fs/promises";
import type { Server } from "node:http";
import pg from "pg";
import { composePersonaV2 } from "../../../src/composition/compose-persona-v2.js";
import { applyPersonaMigrations } from "../../../src/infrastructure/persistence/persona-v2/migrate.js";
import { personaV2TestDatabaseUrl } from "../../../src/config/persona-v2-test.js";
import { testConfig } from "../../../src/config/env.js";
import { PersonaNotificationHttps } from "../../../src/infrastructure/persona-v2/notification-transport.js";
import { externalProviderFixture } from "../external-provider.js";
import { GestaoQ01HubStore } from "./hub-gateway.js";
import {
  GESTAO_Q01_CLIENTS,
  GESTAO_Q01_HOLDERS,
  GESTAO_Q01_USERS,
  type GestaoQ01BrowserProfile,
} from "./identities.js";
import {
  GESTAO_Q01_DATABASE_PREFIXES,
  GESTAO_Q01_HOST,
  GESTAO_Q01_ORIGIN,
  GESTAO_Q01_OUTPUT_DIR,
  GESTAO_Q01_PORTS,
  GESTAO_Q01_PROFILE_DIR,
  GESTAO_Q01_STATE_PATH,
  gestaoQ01DatabaseName,
  gestaoQ01HubWorktreeAvailable,
  gestaoQ01ServicesAvailable,
  isGestaoQ01DatabaseName,
} from "./resources.js";

export { gestaoQ01HubWorktreeAvailable, gestaoQ01ServicesAvailable };

export interface GestaoQ01Harness {
  readonly origin: string;
  readonly store: GestaoQ01HubStore;
  readonly databases: readonly string[];
  readonly profiles: Record<GestaoQ01BrowserProfile, string>;
  readonly simulated: readonly string[];
  close(): Promise<void>;
}

const urlFor = (base: URL, name: string): string => {
  const url = new URL(base);
  url.pathname = `/${name}`;
  return url.toString();
};

/**
 * Starts MCP + decision-capable hub fixture on Q01 ports.
 * PostgreSQL is disposable per service. Hub replicas are in-process until a
 * real hub worktree URL is provided.
 */
export async function startGestaoQ01Harness(): Promise<GestaoQ01Harness> {
  if (!gestaoQ01ServicesAvailable()) {
    throw new Error("PERSONA_V2_TEST_DATABASE_URL obrigatório para o harness Q01.");
  }
  const base = new URL(personaV2TestDatabaseUrl());
  const admin = new pg.Pool({ connectionString: urlFor(base, "postgres") });
  const run = randomUUID().replaceAll("-", "");
  const names = [
    gestaoQ01DatabaseName(GESTAO_Q01_DATABASE_PREFIXES.mcp, run),
    gestaoQ01DatabaseName(GESTAO_Q01_DATABASE_PREFIXES.dataA, run),
    gestaoQ01DatabaseName(GESTAO_Q01_DATABASE_PREFIXES.dataB, run),
  ];
  const owned: string[] = [];
  const pools: pg.Pool[] = [];
  const store = new GestaoQ01HubStore();
  let runtime: Awaited<ReturnType<typeof composePersonaV2>> | undefined;
  let discoveryFixture: Awaited<ReturnType<typeof externalProviderFixture>> | undefined;
  let server: Server | undefined;

  const cleanup = async (): Promise<void> => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server?.close((error) => (error ? reject(error) : resolve())),
      );
    }
    await runtime?.close();
    await discoveryFixture?.close();
    await store.email.close().catch(() => undefined);
    await store.agent.close().catch(() => undefined);
    await Promise.all(pools.map((pool) => pool.end()));
    for (const name of owned) {
      if (!isGestaoQ01DatabaseName(name)) {
        throw new Error("Alvo de limpeza Q01 inválido.");
      }
      await admin.query(`DROP DATABASE "${name}"`);
    }
    await admin.end();
    const state = JSON.parse(await readFile(GESTAO_Q01_STATE_PATH, "utf8").catch(() => "{}")) as {
      run?: string;
    };
    if (state.run === run) {
      await unlink(GESTAO_Q01_STATE_PATH);
    }
  };

  try {
    for (const name of names) {
      await admin.query(`CREATE DATABASE "${name}"`);
      owned.push(name);
    }
    await applyPersonaMigrations(urlFor(base, names[0]!));
    for (const [index, name] of names.slice(1).entries()) {
      const pool = new pg.Pool({ connectionString: urlFor(base, name) });
      pools.push(pool);
      await pool.query("CREATE TABLE orders(id integer PRIMARY KEY, amount numeric(12,2))");
      await pool.query("INSERT INTO orders VALUES (1,$1)", [index === 0 ? "10.25" : "100.75"]);
    }
    await store.email.listen();
    await store.agent.listen();
    discoveryFixture = await externalProviderFixture("mcp_http");
    runtime = await composePersonaV2(
      testConfig({
        DATABASE_URL: urlFor(base, names[0]!),
        PUBLIC_BASE_URL: GESTAO_Q01_ORIGIN,
        PORT: GESTAO_Q01_PORTS.mcp,
        LOG_LEVEL: "silent",
        PLUG_SERVER_BASE_URL: `http://${GESTAO_Q01_HOST}:${GESTAO_Q01_PORTS.hubReplicaA}`,
      }),
      {
        hub: store.gateway("A"),
        externalDiscovery: discoveryFixture.discovery,
        notificationTransport: new PersonaNotificationHttps(undefined, () =>
          Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
        ),
        ownerAuth: {
          hubOrigin: `http://${GESTAO_Q01_HOST}:${GESTAO_Q01_PORTS.hubReplicaA}`,
          login: async (email, password) => {
            const user = Object.values(GESTAO_Q01_USERS).find((item) => item.email === email);
            const client = Object.values(GESTAO_Q01_CLIENTS).find((item) => item.email === email);
            if ((!user && !client) || password !== GESTAO_Q01_USERS.agentOwner.password) {
              throw new Error("Login Q01 inválido.");
            }
            return { accessToken: `q01-${client?.id ?? user?.id ?? email}` };
          },
          profile: async (accessToken) => {
            const id = accessToken.replace(/^q01-/, "");
            const client = Object.values(GESTAO_Q01_CLIENTS).find((item) => item.id === id);
            return { clientId: client?.id ?? id, active: client?.status === "active" };
          },
        },
      },
    );
    await mkdir(GESTAO_Q01_PROFILE_DIR, { recursive: true });
    await mkdir("node_modules/.cache", { recursive: true });
    await writeFile(
      GESTAO_Q01_STATE_PATH,
      JSON.stringify({
        run,
        databaseName: names[0],
        origin: GESTAO_Q01_ORIGIN,
        holders: {
          persona: GESTAO_Q01_HOLDERS.personaResponsible.id,
          source: GESTAO_Q01_HOLDERS.sourceHolder.id,
          agentOwner: GESTAO_Q01_HOLDERS.agentOwner.id,
        },
      }),
      "utf8",
    );
    const profiles = {
      client: `${GESTAO_Q01_PROFILE_DIR}/client.json`,
      gestao: `${GESTAO_Q01_PROFILE_DIR}/gestao.json`,
    } as const;
    await writeFile(profiles.client, JSON.stringify({ cookies: [], origins: [] }), "utf8");
    await writeFile(profiles.gestao, JSON.stringify({ cookies: [], origins: [] }), "utf8");
    server = runtime.app.listen(GESTAO_Q01_PORTS.mcp, GESTAO_Q01_HOST);
    await new Promise<void>((resolve, reject) => {
      server?.once("listening", resolve);
      server?.once("error", reject);
    });
    return {
      origin: GESTAO_Q01_ORIGIN,
      store,
      databases: names,
      profiles,
      simulated: simulatedParts(),
      close: cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

const simulatedParts = (): readonly string[] => {
  const parts = [
    "hub de decisões em memória do harness (não é o processo plug_server)",
    "e-mail capturado localmente, sem SMTP",
    "agente HTTP controlável, sem instalação Windows",
  ];
  if (!gestaoQ01HubWorktreeAvailable()) {
    parts.push("réplicas A/B in-process; processos HTTP reais exigem GESTAO_Q01_HUB_A_URL");
  }
  return parts;
};

export const gestaoQ01OutputDir = (): string => GESTAO_Q01_OUTPUT_DIR;
