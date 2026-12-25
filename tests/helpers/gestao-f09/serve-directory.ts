// This process must inherit neither the MCP's environment nor the Hub's .env.
// The test starts it in an empty directory and receives synthetic fixtures over IPC.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { join } from "node:path";
import process from "node:process";
import { URL } from "node:url";
import type { Express } from "express";

assert(process.send && process.env.NODE_ENV === "test");
assert(process.env.DATABASE_URL && process.env.GESTAO_I02_HUB_CHECKOUT);
const url = new URL(process.env.DATABASE_URL);
assert(url.hostname === "127.0.0.1" && !url.search && !url.hash);
assert(/^\/f09_hub_[a-f0-9]{32}_test$/.test(url.pathname));
process.on("disconnect", () => process.exit(0));

const hub = createRequire(join(process.env.GESTAO_I02_HUB_CHECKOUT, "package.json"));
hub("tsx/cjs");
const { env } = hub("./src/shared/config/env.ts") as { env: Record<string, string> };
assert.equal(env.databaseUrl, url.toString());
assert.equal(env.persistenceMode, "prisma");
assert.equal(env.emailSenderMode, "noop");
interface Seed<T = unknown> {
  create(input: { data: Record<string, unknown> }): Promise<T>;
}
interface SeedDatabase {
  user: Seed<{ id: string; email: string }>;
  client: Seed<{ id: string }>;
  registrationApprovalToken: Seed;
  agent: Seed;
  agentIdentity: Seed;
  clientAgentAccess: Seed;
  pwaSubscription: Seed;
  pwaDelivery: Seed;
  auditEvent: Seed;
}
const { prismaClient: db } = hub("./src/infrastructure/database/prisma/client.ts") as {
  prismaClient: SeedDatabase;
};
const limits = hub("./src/presentation/http/middlewares/rate_limit.middleware.ts") as {
  registerHttpRateLimits(): void;
};
limits.registerHttpRateLimits();
const { createApp } = hub("./src/app.ts") as { createApp(): Express };
const password = "F09!aA84" + randomUUID();
const bcrypt = hub("@node-rs/bcrypt") as { hash(value: string): Promise<string> };
const passwordHash = await bcrypt.hash(password);
const user = (role = "user", status = "active") =>
  db.user.create({ data: { email: randomUUID() + "@example.test", passwordHash, role, status } });
const manager = await user("admin");
const owner = await user();
const destination = await user();
const pending = await user("user", "pending");
await db.registrationApprovalToken.create({
  data: {
    id: randomUUID().replaceAll("-", "").repeat(2),
    userId: pending.id,
    expiresAt: new Date(Date.now() + 300_000),
  },
});

const agentId = randomUUID();
await db.agent.create({
  data: { agentId, name: "F09", status: "inactive", lastLoginUserId: owner.id },
});
await db.agentIdentity.create({
  data: {
    agentId,
    userId: owner.id,
    installationVersion: 1,
    installationHash: "a".repeat(64),
    installationId: randomUUID(),
  },
});
const { id: clientId } = await db.client.create({
  data: {
    email: randomUUID() + "@example.test",
    name: "F09",
    lastName: "Client",
    userId: owner.id,
    passwordHash,
    status: "active",
  },
});
const secret = "f09-private-marker";
await db.clientAgentAccess.create({ data: { agentId, clientId, clientToken: secret } });
const installationId = randomUUID();
await db.pwaSubscription.create({
  data: {
    installationId,
    clientId,
    endpoint: "https://push.invalid/" + installationId,
    p256dh: secret,
    auth: secret,
  },
});
await db.pwaDelivery.create({
  data: { id: randomUUID(), installationId, clientId, eventId: randomUUID(), type: "test" },
});
await db.auditEvent.create({
  data: {
    id: randomUUID(),
    eventType: "agent.reactivated",
    actorUserId: manager.id,
    actorRole: "admin",
    agentId,
    payloadJson: { note: secret },
  },
});
const server = createApp().listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert(address && typeof address !== "string");
process.send({
  port: address.port,
  email: manager.email,
  user: owner.email,
  password,
  agentId,
  clientId,
  installationId,
  userId: pending.id,
  newOwnerId: destination.id,
});
