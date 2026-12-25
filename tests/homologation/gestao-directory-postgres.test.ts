import { execFile, fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import request from "supertest";
import { expect, it } from "vitest";
import { z } from "zod";
import {
  directoryPage,
  type DirectoryChange,
} from "../../src/application/persona-v2/gestao-admin-directory.js";
import { directoryActions } from "../../src/application/persona-v2/gestao-directory-tools.js";
import { composePersonaV2 } from "../../src/composition/compose-persona-v2.js";
import { testConfig } from "../../src/config/env.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";
import { gestaoI02HubCheckout } from "../helpers/gestao-i02/spawn-hub.js";

const origin = { Host: "mcp.fixture.test", Origin: "https://mcp.fixture.test" };
const prefix = "/api/gestao/global/";
const fixture = z.object({
  port: z.int().positive().max(65535),
  email: z.email(),
  user: z.email(),
  password: z.string(),
  agentId: z.uuid(),
  clientId: z.uuid(),
  installationId: z.uuid(),
  userId: z.uuid(),
  newOwnerId: z.uuid(),
});
type Runtime = Awaited<ReturnType<typeof composePersonaV2>>;

async function runFlow(runtime: Runtime, f: z.infer<typeof fixture>) {
  const browser = request(runtime.app);
  async function login(email: string) {
    const res = await browser
      .post("/api/gestao/login")
      .set(origin)
      .send({ email, password: f.password })
      .expect(200);
    const { csrfToken } = z.object({ csrfToken: z.string() }).parse(res.body);
    const cookie = z.array(z.string()).parse(res.headers["set-cookie"])[0]!.split(";")[0]!;
    return { ...origin, "x-csrf-token": csrfToken, Cookie: cookie };
  }
  const admin = await login(f.email);
  const user = await login(f.user);
  await browser
    .get(prefix + "diretorio?kind=users")
    .set(user)
    .expect(403);
  const find = async (list: string, id: string) => {
    const route = ["auditoria", "dispositivos"].includes(list)
      ? list + "?"
      : "diretorio?kind=" + list + "&";
    const res = await browser
      .get(prefix + route + "search=" + id)
      .set(admin)
      .expect(200);
    expect(res.text).not.toContain("f09-private-marker");
    const page = directoryPage.parse(res.body);
    expect(page.items).toHaveLength(1);
    const item = page.items[0]!;
    expect(list === "auditoria" ? item.agentId : item.id).toBe(id);
    return item;
  };
  const pending = await find("registrations", f.userId);
  const agent = await find("agents", f.agentId);
  const subscription = await find("dispositivos", f.installationId);
  await find("users", f.newOwnerId);
  await find("clients", f.clientId);
  await find("auditoria", f.agentId);
  const issued = await browser
    .post("/api/gestao/tokens")
    .set(admin)
    .send({
      attemptId: randomUUID(),
      name: "F09",
      agentIds: [f.agentId],
      actions: directoryActions,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    })
    .expect(201);
  const { tokenId, bearer } = z
    .object({ tokenId: z.uuid(), bearer: z.string() })
    .parse(issued.body);
  const consent = (enabled: boolean) =>
    browser
      .post("/api/gestao/tokens/" + tokenId + "/diretorio")
      .set(admin)
      .send({ expectedVersion: 1, enabled })
      .expect(200);
  const rpc = async (name: string, args: object) => {
    const res = await browser
      .post("/mcp/gestao")
      .set(origin)
      .set("Authorization", "Bearer " + bearer)
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
      .expect(200);
    expect(res.text).not.toMatch(
      /@example\.test|f09-private-marker|payloadJson|p256dh|push\.invalid/,
    );
    return z.object({ result: z.object({ structuredContent: z.unknown() }) }).parse(res.body).result
      .structuredContent;
  };
  await consent(true);
  const revisions = z.object({ items: z.array(z.object({ revision: z.string() })).length(1) });
  const queue = await rpc("consultar_diretorio_global", {
    kind: "registrations",
    search: f.userId,
  });
  expect(revisions.parse(queue).items[0]?.revision).toBe(pending.revision);
  const devices = await rpc("listar_dispositivos_globais", { search: f.installationId });
  expect(revisions.parse(devices).items[0]?.revision).toBe(subscription.revision);
  expect(await rpc("consultar_auditoria_global", { search: f.agentId })).toMatchObject({
    items: [{ agentId: f.agentId, eventType: "agent.reactivated" }],
  });
  const ticket = z.object({ ticket: z.uuid() });
  async function decide(name: string, change: DirectoryChange) {
    const manual = await browser
      .post(prefix + "previa")
      .set(admin)
      .send(change)
      .expect(200);
    const { kind, ...args } = change;
    const { review } = z.object({ review: z.string() }).parse(await rpc(name, args));
    const preview = await browser
      .post(prefix + "previa")
      .set(admin)
      .send({ review })
      .expect(200);
    expect(preview.body).toMatchObject({
      change,
      impact: { target: { revision: change.revision } },
    });
    if (kind === "transfer")
      expect(preview.body).toMatchObject({ impact: { newOwner: { id: f.newOwnerId } } });
    const confirm = (body: unknown) =>
      browser
        .post(prefix + "confirmar")
        .set(admin)
        .send({ ...ticket.parse(body), confirmed: true });
    // Exercise supersession once and replay on every write, within the real 10/minute limit.
    if (kind === "registration") await confirm(manual.body).expect(403);
    await confirm(preview.body).expect(200);
    await confirm(preview.body).expect(403);
  }
  await decide("preparar_decisao_cadastro", {
    kind: "registration",
    decision: "approve",
    userId: f.userId,
    revision: pending.revision,
  });
  await decide("preparar_transferencia_agente", {
    kind: "transfer",
    agentId: f.agentId,
    newOwnerId: f.newOwnerId,
    revision: agent.revision,
  });
  const moved = await find("agents", f.agentId);
  expect(moved).toMatchObject({ ownerId: f.newOwnerId, status: "inactive" });
  await decide("preparar_reativacao_agente", {
    kind: "reactivate",
    agentId: f.agentId,
    revision: moved.revision,
  });
  await decide("preparar_revogacao_dispositivo", {
    kind: "revokeDevice",
    clientId: f.clientId,
    installationId: f.installationId,
    revision: subscription.revision,
  });
  await consent(false);
}

it("F09 integra as sete operações do Hub Prisma ao console e à IA com revisão e consumo único", async () => {
  const base = new URL(personaV2TestDatabaseUrl());
  if (base.hostname !== "127.0.0.1" || base.search || base.hash || process.env.NODE_ENV !== "test")
    throw Error("Use somente a URL de PostgreSQL descartável em 127.0.0.1 sem parâmetros.");
  const checkout = resolve(gestaoI02HubCheckout());
  const suffix = randomUUID().replaceAll("-", "") + "_test";
  const hubName = "f09_hub_" + suffix;
  const mcpName = "f09_mcp_" + suffix;
  const database = (name: string) => new URL("/" + name, base).toString();
  const cwd = await mkdtemp(join(tmpdir(), "mcp-f09-"));
  const admin = new pg.Pool({ connectionString: database("postgres") });
  const hub = new pg.Pool({ connectionString: database(hubName) });
  const created: string[] = [];
  let runtime: Runtime | undefined;
  let child: ChildProcess | undefined;
  try {
    for (const name of [hubName, mcpName]) {
      await admin.query('CREATE DATABASE "' + name + '"');
      created.push(name);
    }
    const env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: tmpdir(),
      TMP: tmpdir(),
      NODE_ENV: "test",
      DATABASE_URL: database(hubName),
      GESTAO_I02_HUB_CHECKOUT: checkout,
      MCP_MANAGEMENT_ENABLED: "true",
      MCP_MANAGEMENT_ORIGINS: origin.Origin,
      CONTAINER_PERSISTENCE_MODE: "prisma",
      CONTAINER_EMAIL_SENDER_MODE: "noop",
    };
    await promisify(execFile)(
      process.execPath,
      [
        join(checkout, "node_modules/prisma/build/index.js"),
        "migrate",
        "deploy",
        "--config",
        join(checkout, "prisma.config.ts"),
      ],
      { env, cwd, timeout: 120000, windowsHide: true },
    );
    await applyPersonaMigrations(database(mcpName));
    child = fork(resolve("tests/helpers/gestao-f09/serve-directory.ts"), [], {
      cwd,
      env,
      execArgv: [],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const [message] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(45000) }),
      once(child, "exit").then(() => {
        throw Error("Falha ao iniciar o Hub Prisma de teste.");
      }),
    ]);
    const f = fixture.parse(message);
    runtime = await composePersonaV2(
      testConfig({
        DATABASE_URL: database(mcpName),
        PLUG_SERVER_BASE_URL: "http://127.0.0.1:" + f.port,
        PUBLIC_BASE_URL: origin.Origin,
        PERSONA_V2_MANAGEMENT_WEB: true,
        PERSONA_V2_MANAGEMENT_OWNER_READS: true,
        PERSONA_V2_MANAGEMENT_PREPARE: true,
      }),
    );
    await runFlow(runtime, f);
    const result = await hub.query(
      `SELECT (SELECT status FROM users WHERE id=$1) AS registration,
      (SELECT status FROM agents WHERE agent_id=$2) AS agent,
      (SELECT user_id FROM agent_identities WHERE agent_id=$2) AS owner,
      NOT EXISTS(SELECT FROM client_agent_accesses WHERE agent_id=$2) AS unlinked,
      NOT EXISTS(SELECT FROM "PwaSubscription" WHERE "installationId"=$3) AS revoked,
      (SELECT done FROM "PwaDelivery" WHERE "installationId"=$3) AS cancelled`,
      [f.userId, f.agentId, f.installationId],
    );
    expect(result.rows).toEqual([
      {
        registration: "active",
        agent: "active",
        owner: f.newOwnerId,
        unlinked: true,
        revoked: true,
        cancelled: true,
      },
    ]);
  } finally {
    try {
      if (child?.connected) child.disconnect();
      await Promise.all([runtime?.close(), hub.end()]);
    } finally {
      try {
        for (const name of created) await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)');
      } finally {
        await admin.end();
        await rmdir(cwd);
      }
    }
  }
});
