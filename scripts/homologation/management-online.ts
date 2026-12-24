import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { testConfig } from "../../src/config/env.js";
import { NodeCryptoAdapter } from "../../src/infrastructure/crypto/node-crypto.adapter.js";
import { createPino } from "../../src/infrastructure/logging/pino-logger.adapter.js";
import { PinoLoggerAdapter } from "../../src/infrastructure/logging/pino-logger.adapter.js";
import type { composePersonaV2 } from "../../src/composition/compose-persona-v2.js";
import type { createPersonaWorker } from "../../src/infrastructure/persona-v2/worker.js";
import {
  isManagementExpansion,
  readMigrations,
  schemaDigest,
} from "../../src/infrastructure/persistence/persona-v2/migration-package.js";

const base = new URL(personaV2TestDatabaseUrl());
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) || base.search || base.hash)
  throw Error("Exige PostgreSQL local descartável.");
const name = "persona_v2_online_" + randomUUID().replaceAll("-", "") + "_test";
const url = new URL("/" + name, base).href;
const admin = new pg.Pool({ connectionString: new URL("/postgres", base).href });
const pool = new pg.Pool({ connectionString: url });
const prepared = resolve(process.argv[2] ?? "../plug_worktrees/plug_mcp/gestao-prepare-0057");
const current = resolve(".");
const config = testConfig({
  NODE_ENV: "production",
  PERSONA_V2_DEPLOYMENT: "test-server",
  MCP_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  DATABASE_URL: url,
  PUBLIC_BASE_URL: "https://mcp.fixture.test",
  PLUG_SERVER_BASE_URL: "https://hub.fixture.test",
  LOG_LEVEL: "silent",
});
const load = (root: string, file: string) =>
  import(pathToFileURL(join(root, "dist", file + ".js")).href);
const path = "infrastructure/persistence/persona-v2/";
const old = (await load(prepared, path + "migrate")) as {
  applyPersonaMigrations: (url: string) => Promise<void>;
};
const { expansionPermit } = (await load(prepared, path + "online-migration")) as {
  expansionPermit: () => string;
};
const { applyOnlineMigration } = (await load(current, path + "online-migration")) as {
  applyOnlineMigration: (url: string, permit: string) => Promise<string>;
};
const files = readMigrations();
assert(isManagementExpansion(files));
const permit = expansionPermit();
assert.equal(permit, schemaDigest(files));
const running = new Set<() => Promise<void>>();
async function start(root: string) {
  const mod = (await load(root, "composition/compose-persona-v2")) as {
    composePersonaV2: typeof composePersonaV2;
  };
  const runtime = await mod.composePersonaV2(config);
  const listener = runtime.app.listen(0, "127.0.0.1");
  const stop = async () => {
    running.delete(stop);
    await new Promise<void>((done) => listener.close(() => done()));
    await runtime.close();
  };
  running.add(stop);
  await once(listener, "listening");
  const address = listener.address();
  assert(address && typeof address !== "string");
  const probe = async () => {
    const result = await fetch("http://127.0.0.1:" + address.port + "/ready", {
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(result.status, 200);
    assert.equal(((await result.json()) as { ready: boolean }).ready, true);
  };
  await probe();
  return { probe, stop };
}
async function cycle(root: string) {
  const mod = (await load(root, "infrastructure/persona-v2/worker")) as {
    createPersonaWorker: typeof createPersonaWorker;
  };
  const worker = mod.createPersonaWorker(
    pool,
    new NodeCryptoAdapter(config.MCP_ENCRYPTION_KEY, config.MCP_ENCRYPTION_KEY_ID),
    new PinoLoggerAdapter(createPino("silent", false)),
    undefined,
    config.PUBLIC_BASE_URL,
  );
  try {
    await worker.start(60000);
    assert.equal(worker.health(), "healthy");
  } finally {
    await worker.stop();
  }
}
let created = false;
try {
  await admin.query('CREATE DATABASE "' + name + '"');
  created = true;
  await old.applyPersonaMigrations(url);
  const first = await start(prepared);
  await cycle(prepared);
  await assert.rejects(() => start(current));
  let serving = first,
    active = true,
    probes = 0;
  const traffic = (async () => {
    while (active) {
      await serving.probe();
      probes++;
    }
  })();
  // Attach the failure handler immediately, then surface it after draining.
  void traffic.catch(() => {
    active = false;
  });
  let during = 0;
  try {
    const before = probes;
    assert.equal(await applyOnlineMigration(url, permit), "ddl");
    during = probes - before;
    await cycle(prepared);
    const next = await start(current);
    serving = next;
    await cycle(current);
    await next.probe();
    await first.stop();
    const rollback = await start(prepared);
    serving = rollback;
    await cycle(prepared);
    await rollback.probe();
    await next.stop();
    assert.equal(await applyOnlineMigration(url, permit), "unchanged");
  } finally {
    active = false;
    await traffic;
  }
  assert(during > 0);
  process.stdout.write(
    JSON.stringify({ probes, during, failed: 0, rollback: true, workerCycles: 4 }) + "\n",
  );
} finally {
  for (const stop of running) await stop();
  await pool.end();
  try {
    if (created) await admin.query('DROP DATABASE "' + name + '"');
  } finally {
    await admin.end();
  }
}
