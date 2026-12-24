import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { registerGestaoCredentialSurface } from "../../../src/infrastructure/http/gestao-registration.js";
import { GESTAO_OAUTH_SCOPE } from "../../../src/application/persona-v2/gestao-catalog.js";
import { gestaoOauthFixture } from "../../helpers/gestao-oauth-fixture.js";

const rpc = (method: string, params?: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id: 1,
  method,
  ...(params ? { params } : {}),
});

describe("M06 MCP de gestão", () => {
  it("separa Bearer manual, OAuth, descoberta e recusa SQL ou token cruzado", async () => {
    const f = await gestaoOauthFixture();
    const app = express();
    app.use(express.json());
    registerGestaoCredentialSurface(app, {
      oauth: f.oauth,
      tokens: f.tokens,
      publicBaseUrl: f.origin,
    });
    const issued = await f.issue();
    const resource = await request(app)
      .get("/.well-known/oauth-protected-resource/mcp/gestao/chatgpt")
      .set("Host", "gestao.fixture.test")
      .expect(200);
    expect(resource.body.resource).toBe(f.policy.resource);
    expect(resource.body.scopes_supported).toEqual([GESTAO_OAUTH_SCOPE]);
    const as = await request(app)
      .get("/.well-known/oauth-authorization-server/oauth/gestao")
      .set("Host", "gestao.fixture.test")
      .expect(200);
    expect(as.body.issuer).toBe(f.policy.issuer);
    expect(as.body.authorization_endpoint).toContain("/oauth/gestao/authorize");
    await request(app).get("/.well-known/oauth-authorization-server").expect(404);
    const listed = await request(app)
      .post("/mcp/gestao")
      .set("Host", "gestao.fixture.test")
      .set("Authorization", `Bearer ${issued.bearer}`)
      .send(rpc("tools/list"))
      .expect(200);
    const names = (listed.body.result.tools as { name: string }[]).map((tool) => tool.name);
    expect(names).toEqual([
      "listar_meus_agentes",
      "listar_solicitacoes_recebidas",
      "preparar_decisao_de_acesso",
    ]);
    const hidden = await request(app)
      .post("/mcp/gestao")
      .set("Host", "gestao.fixture.test")
      .set("Authorization", `Bearer ${issued.bearer}`)
      .send(rpc("tools/call", { name: "consultar_fonte" }))
      .expect(200);
    expect(hidden.body.result.isError).toBe(true);
    expect(JSON.stringify(hidden.body)).not.toMatch(/SELECT|fonteId|skill/i);
    const oauthDenied = await request(app)
      .post("/mcp/gestao/chatgpt")
      .set("Host", "gestao.fixture.test")
      .set("Authorization", `Bearer ${issued.bearer}`)
      .send(rpc("initialize"))
      .expect(401);
    expect(oauthDenied.headers["www-authenticate"]).toContain(
      "/.well-known/oauth-protected-resource/mcp/gestao/chatgpt",
    );
    expect(oauthDenied.headers["www-authenticate"]).not.toContain("/mcp/chatgpt");
    const { code } = await f.flow(issued.bearer);
    const tokens = await f.oauth.token({
      grant_type: "authorization_code",
      code,
      client_id: f.clientId,
      redirect_uri: f.redirectUri,
      resource: f.policy.resource,
      code_verifier: f.verifier,
    });
    await request(app)
      .post("/mcp/gestao")
      .set("Host", "gestao.fixture.test")
      .set("Authorization", `Bearer ${tokens.access_token}`)
      .send(rpc("tools/list"))
      .expect(401);
    const connected = await request(app)
      .post("/mcp/gestao/chatgpt")
      .set("Host", "gestao.fixture.test")
      .set("Authorization", `Bearer ${tokens.access_token}`)
      .send(rpc("tools/list"))
      .expect(200);
    expect((connected.body.result.tools as { name: string }[]).map((tool) => tool.name)).toEqual(
      names,
    );
  });
});
