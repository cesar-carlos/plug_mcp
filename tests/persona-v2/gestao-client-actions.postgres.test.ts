import express from "express";
import { randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { it, expect } from "vitest";
import { registerClientActions } from "../../src/infrastructure/http/gestao-client-actions.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { applyPersonaMigrations } from "../../src/infrastructure/persistence/persona-v2/migrate.js";

it("F07 vincula preflight, consumo único, perda de resposta, retomada e cancelamento à conta e à credencial", async () => {
  const name = "persona_v2_actions_" + randomUUID().replaceAll("-", "") + "_test";
  const base = personaV2TestDatabaseUrl();
  const url = new URL("/" + name, base).href;
  const admin = new pg.Pool({ connectionString: new URL("/postgres", base).href });
  const pool = new pg.Pool({ connectionString: url });
  await admin.query('CREATE DATABASE "' + name + '"');
  try {
    await applyPersonaMigrations(url);
    const action = {
      clientId: "client",
      agentId: "agent",
      actionId: "published",
      definitionHash: "a".repeat(64),
      label: "Relatório",
    };
    const actor = {
      ownerId: "owner",
      linkId: "link",
      clientId: "client",
      version: 1,
      access: "access",
      sid: "sid",
      personaId: "persona",
      origin: "https://fixture.test",
    };
    let runs = 0,
      cancels = 0,
      replay = false,
      hash = action.definitionHash;
    const review = randomUUID();
    let allowed = true;
    let guard: number | undefined;
    const setup = () => {
      const app = express();
      app.use(express.json());
      registerClientActions(
        app,
        "/test",
        {
          pool,
          actions: [action],
          review: async (id) => {
            if (!allowed || id !== review) throw Error();
            return { key, expiresAt: new Date().toISOString(), tokenId: "token", oauth: false };
          },
        },
        async () => actor,
        async (_origin, _access, _agent, method, params) => {
          if (method === "rpc.discover")
            return {
              methods: ["validateRun", "run", "getExecution", "cancel"].map((name) => ({
                name: "agent.action." + name,
              })),
            };
          if (method === "agent.action.validateRun" || method === "agent.action.run")
            expect(params).toMatchObject({ expected_definition_hash: action.definitionHash });
          if (method === "agent.action.validateRun")
            return {
              action_id: action.actionId,
              valid: true,
              definition_guard_version: guard,
              definition_snapshot_hash: `sha256:${hash}`,
              would_replay_existing_execution: replay,
              ...(replay ? { existing_execution_id: "exec" } : {}),
            };
          if (method === "agent.action.run") {
            runs++;
            throw Error("ack");
          }
          if (method === "agent.action.cancel") {
            cancels++;
            return {};
          }
          expect(params).toMatchObject({ execution_id: "exec", include_output: false });
          return {
            execution_id: "exec",
            action_id: action.actionId,
            status: "running",
            definition_snapshot_hash: `sha256:${hash}`,
            stdout: "private",
          };
        },
      );
      app.use(
        (
          _err: unknown,
          _req: express.Request,
          res: express.Response,
          _next: express.NextFunction,
        ) => {
          res.sendStatus(403);
        },
      );
      return (body: object) =>
        request(app)
          .post("/test/acoes")
          .send({ accountRef: "local", ...body });
    };
    const send = setup();
    const key = String((await send({ step: "list" }).expect(200)).body.actions[0].key);
    const baseInput = { key, credential: randomUUID() };
    const delegated = { ...baseInput, step: "prepare", review };
    await send(delegated).expect(403);
    guard = 2;
    await send(delegated).expect(403);
    guard = 1;
    await send(delegated).expect(200, { id: review, status: "prepared" });
    await send(delegated).expect(403);
    await send({ ...baseInput, id: review, step: "run", confirm: true }).expect(403);
    allowed = false;
    await send({ ...baseInput, id: review, review, step: "run", confirm: true }).expect(403);
    const { id } = (await send({ ...baseInput, step: "prepare" }).expect(200)).body;
    const run = { ...baseInput, id, step: "run", confirm: true };
    await send({ ...run, command: "injetado" }).expect(403);
    await send({ ...run, credential: randomUUID() }).expect(403);
    actor.version++;
    await send(run).expect(403);
    actor.version--;
    hash = "b".repeat(64);
    await send(run).expect(403);
    hash = action.definitionHash;
    expect(runs).toBe(0);
    const replies = await Promise.all([send(run), send(run)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(replies.find((r) => r.status === 200)?.body).toEqual({ id, status: "unknown" });
    replay = true;
    const resumed = setup();
    const status = await resumed({ ...baseInput, id, step: "status" }).expect(200);
    expect(status.body).toEqual({ id, status: "running", cancelRequested: false });
    await resumed({ ...run, step: "cancel" }).expect(200);
    await resumed({ ...run, step: "cancel" }).expect(403);
    expect(cancels).toBe(1);
    expect(runs).toBe(1);
    expect(JSON.stringify((await pool.query("SELECT * FROM gestao_action_v2")).rows)).not.toContain(
      baseInput.credential,
    );
  } finally {
    await pool.end();
    await admin.query('DROP DATABASE "' + name + '"');
    await admin.end();
  }
});
