import express from "express";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { registerGestaoOAuthRoutes } from "../../../src/infrastructure/http/gestao-oauth.js";
import { gestaoOAuthPolicy } from "../../../src/application/persona-v2/gestao-catalog.js";

it("correlaciona falhas da gestão sem expor credenciais nem metadados da persona", async () => {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  const fail = async () => {
    throw Error("private-fixture");
  };
  const warn = vi.fn();
  const origin = "https://gestao.fixture.test";
  registerGestaoOAuthRoutes(
    app,
    {
      policy: gestaoOAuthPolicy(origin, {}),
      begin: fail,
      token: fail,
    } as unknown as Parameters<typeof registerGestaoOAuthRoutes>[1],
    { warn } as unknown as NonNullable<Parameters<typeof registerGestaoOAuthRoutes>[2]>,
  );
  const html = await request(app)
    .get("/oauth/gestao/authorize")
    .set("Host", "gestao.fixture.test")
    .expect(503);
  expect(html.text).toContain(html.headers["x-support-id"]);
  expect(html.text).not.toMatch(/private-fixture|reconect/i);
  expect(html.text).not.toContain("/oauth/persona-v2");
  const token = await request(app)
    .post("/oauth/gestao/token")
    .set("Host", "gestao.fixture.test")
    .type("form")
    .send({ grant_type: "refresh_token", refresh_token: "private-fixture" })
    .expect(503);
  expect(token.body).toEqual({ error: "temporarily_unavailable" });
  expect(warn).toHaveBeenCalledWith(
    "gestao oauth failed",
    expect.objectContaining({ supportId: token.headers["x-support-id"], stage: "refresh" }),
  );
  expect(JSON.stringify(warn.mock.calls)).not.toContain("private-fixture");
  const persona = await request(app).get("/.well-known/oauth-authorization-server").expect(404);
  expect(persona.body).toEqual({});
});
