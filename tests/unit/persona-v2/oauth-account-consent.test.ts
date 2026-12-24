import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { registerPersonaOAuthRoutes as register } from "../../../src/infrastructure/http/persona-v2-oauth.js";

const first = randomUUID();
const second = randomUUID();
const agent = randomUUID();
const other = randomUUID();
const grant = (id: string, agentId: string) => [
  id + ":conta",
  id + ":consultar",
  id + ":" + agentId,
];
const fixture = () => {
  const app = express();
  const consent = vi.fn(async () => "https://client.test/done");
  register(
    app,
    {
      policy: { issuer: "https://example.test", resource: "https://example.test/mcp" },
      consent,
    } as unknown as Parameters<typeof register>[1],
    {} as Parameters<typeof register>[2],
  );
  const post = (fields: string[], confirmed = "yes") =>
    request(app)
      .post("/oauth/persona-v2/consent")
      .set("Host", "example.test")
      .set("Origin", "https://example.test")
      .type("form")
      .send({ transaction: "tx", csrf: "csrf", confirmed, clientManagement: fields });
  return { consent, post };
};
it("envia ações e agentes separados por conta e não herda opções desmarcadas", async () => {
  const { post, consent } = fixture();
  await post([
    ...grant(first, agent),
    first + ":solicitar",
    ...grant(second, other),
    second + ":reenviar",
  ]).expect(303);
  expect(consent).toHaveBeenCalledWith(
    "tx",
    "",
    "csrf",
    expect.objectContaining({
      clientManagement: [
        { grantId: first, actions: ["consultar", "solicitar"], agentIds: [agent] },
        { grantId: second, actions: ["consultar", "reenviar"], agentIds: [other] },
      ],
    }),
  );
  await post([]).expect(303);
  expect(consent).toHaveBeenLastCalledWith(
    "tx",
    "",
    "csrf",
    expect.not.objectContaining({ clientManagement: expect.anything() }),
  );
  await post([first + ":conta"], "no").expect(303);
  expect(consent).toHaveBeenLastCalledWith("tx", "", "csrf", null);
});
it("rejeita conta implícita, IDs cruzados, ação desconhecida, repetição e dependência ausente", async () => {
  const { post, consent } = fixture();
  for (const fields of [
    [first + ":conta"],
    [first + ":consultar", first + ":" + agent],
    [first + ":conta", first + ":consultar", second + ":" + other],
    [...grant(first, agent), first + ":aprovar"],
    [...grant(first, agent), first + ":consultar"],
    [...grant(first, agent), first + ":solicitar_ids_novos"],
    [...grant(first, agent), first + ":solicitar:outro"],
    Array.from({ length: 11 }, () => grant(randomUUID(), agent)).flat(),
  ]) {
    await post(fields).expect(400);
  }
  expect(consent).not.toHaveBeenCalled();
});
it("comporta o máximo de escolhas explícitas de dez contas", async () => {
  const { post, consent } = fixture();
  const fields = Array.from({ length: 10 }, () => {
    const id = randomUUID();
    return [
      "conta",
      "consultar",
      "solicitar",
      "solicitar_ids_novos",
      "reenviar",
      ...Array.from({ length: 100 }, () => randomUUID()),
    ].map((field) => id + ":" + field);
  }).flat();
  await post(fields).expect(303);
  expect(consent).toHaveBeenCalledTimes(1);
});
