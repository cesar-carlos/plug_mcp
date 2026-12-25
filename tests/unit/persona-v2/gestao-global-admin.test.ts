import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { it, expect, vi } from "vitest";
import { registerGlobalAdmin } from "../../../src/infrastructure/http/gestao-global-admin.js";
import type { GestaoWebSessions } from "../../../src/application/persona-v2/gestao-web-sessions.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import {
  globalActions,
  globalDescriptors,
} from "../../../src/application/persona-v2/gestao-global-admin.js";

it("limita a descoberta global às cinco permissões e não anuncia confirmação por IA", () => {
  expect(globalDescriptors(globalActions)).toHaveLength(12);
  expect(globalDescriptors(["consultar_metricas_do_hub", "confirmar"])).toMatchObject([
    {
      name: "consultar_metricas_do_hub",
      inputSchema: { additionalProperties: false, required: [] },
    },
  ]);
});
it("revalida papel e impacto e consome a confirmação uma vez, mesmo em duas abas", async () => {
  const app = express();
  app.use(express.json());
  const actor = { userId: randomUUID(), admin: false };
  const session = {
    readGestao: async () => actor,
    readAsOwner: async (_: string, run: (token: string) => Promise<unknown>) => run("jwt"),
  };
  const agent = {
    agentId: randomUUID(),
    status: "active",
    updatedAt: new Date().toISOString(),
    name: "A",
    profileVersion: 1,
    links: 2,
    document: "private",
  };
  const user = {
    userId: randomUUID(),
    role: "user",
    status: "blocked",
    authorityVersion: 2,
    blockedFromStatus: "pending",
  };
  const writes: string[] = [];
  const send = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      writes.push(url);
      return Response.json({ agent: { ...agent, status: "inactive" } });
    }
    if (init?.method === "PATCH") {
      writes.push(url);
      return Response.json({ user: { id: user.userId, status: "active" } });
    }
    return Response.json(url.includes("kind=user") ? user : agent);
  });
  registerGlobalAdmin(
    app,
    session as unknown as GestaoWebSessions,
    "https://hub.test",
    "https://mcp.test",
    false,
    new NodeCryptoAdapter("a".repeat(64), "initial"),
    undefined,
    undefined,
    send as unknown as typeof fetch,
  );
  app.use(
    (_e: unknown, _r: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.sendStatus(403);
    },
  );
  const post = (path: string, body: Record<string, unknown>) =>
    request(app)
      .post("/api/gestao/global/" + path)
      .set("Cookie", "persona_gestao=" + "a".repeat(43))
      .send(body);
  const preview = () => post("previa", { agentId: agent.agentId });
  const confirm = (ticket: string) => post("confirmar", { ticket, confirmed: true });
  await preview().expect(403);
  expect(send).not.toHaveBeenCalled();
  actor.admin = true;
  const first = await preview().expect(200);
  expect(first.text).not.toContain("private");
  agent.links = 3;
  await confirm(first.body.ticket as string).expect(403);
  expect(writes).toEqual([]);
  const second = await preview().expect(200);
  const pair = await Promise.all([
    confirm(second.body.ticket as string),
    confirm(second.body.ticket as string),
  ]);
  expect(pair.map((x) => x.status).sort()).toEqual([200, 403]);
  expect(writes).toEqual(["https://hub.test/api/v1/agents/catalog/" + agent.agentId]);
  const reactivate = () => post("previa", { userId: user.userId, status: "active" });
  await reactivate().expect(403);
  user.blockedFromStatus = "active";
  const third = await reactivate().expect(200);
  actor.admin = false;
  await confirm(third.body.ticket as string).expect(403);
  actor.admin = true;
  const fourth = await reactivate().expect(200);
  await confirm(fourth.body.ticket as string).expect(200);
  expect(writes[1]).toBe("https://hub.test/api/v1/admin/users/" + user.userId + "/status");
});
