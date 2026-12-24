import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { registerGestaoTokenRoutes } from "../../../src/infrastructure/http/gestao-tokens.js";
import { gestaoOauthFixture } from "../../helpers/gestao-oauth-fixture.js";
import {
  isGestaoTokenWritePath,
  isTokenWritePath,
} from "../../../src/domain/persona-v2/admin-request-limits.js";

describe("M06 /api/gestao/tokens", () => {
  it("emite, resume, edita, rotaciona e revoga por versão, com segredo só no POST", async () => {
    const f = await gestaoOauthFixture();
    const app = express();
    app.use(express.json());
    registerGestaoTokenRoutes(app, {
      tokens: f.tokens,
      sessions: { read: async () => f.session },
      readSessionId: () => "session",
    });
    const created = await request(app)
      .post("/api/gestao/tokens")
      .send({
        name: "Operador",
        expiresAt: new Date(f.now() + 86_400_000).toISOString(),
        actions: ["listar_meus_agentes"],
      })
      .expect(201);
    expect(created.body.bearer).toEqual(expect.any(String));
    const listed = await request(app).get("/api/gestao/tokens").expect(200);
    expect(listed.body.tokens).toHaveLength(1);
    expect(JSON.stringify(listed.body)).not.toContain(created.body.bearer);
    const edited = await request(app)
      .post(`/api/gestao/tokens/${created.body.tokenId}/editar`)
      .send({
        expectedVersion: listed.body.tokens[0].authorizationVersion,
        name: "Operador",
        expiresAt: new Date(f.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas"],
      })
      .expect(200);
    expect(edited.body.bearer).toBeUndefined();
    const rotated = await request(app)
      .post(`/api/gestao/tokens/${created.body.tokenId}/rotacionar`)
      .send({
        expectedVersion: edited.body.tokenId ? listed.body.tokens[0].authorizationVersion + 1 : 2,
        name: "Operador",
        expiresAt: new Date(f.now() + 86_400_000).toISOString(),
        actions: ["listar_solicitacoes_recebidas"],
      })
      .expect(200);
    expect(rotated.body.bearer).toEqual(expect.any(String));
    expect(rotated.body.bearer).not.toBe(created.body.bearer);
    await request(app)
      .post(`/api/gestao/tokens/${created.body.tokenId}/revogar`)
      .send({})
      .expect(204);
    const after = await request(app).get("/api/gestao/tokens").expect(200);
    expect(after.body.tokens[0].revokedAt).toEqual(expect.any(String));
  });

  it("isola o teto de 1 MiB nas escritas de token de gestão", () => {
    const persona = `/api/admin/personas/${randomUUID()}/tokens`;
    expect(isTokenWritePath(persona, "POST")).toBe(true);
    expect(isGestaoTokenWritePath("/api/gestao/tokens", "POST")).toBe(true);
    expect(isGestaoTokenWritePath("/api/gestao/tokens", "GET")).toBe(false);
    expect(isGestaoTokenWritePath("/api/gestao/sessao", "POST")).toBe(false);
  });
});
