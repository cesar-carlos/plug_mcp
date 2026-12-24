import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { GestaoFonteCadastro } from "../../../src/application/persona-v2/gestao-fonte-cadastro.js";
import {
  GESTAO_FONTE_PATHS,
  GESTAO_FONTE_ROTAS,
} from "../../../src/application/persona-v2/gestao-fonte-rotas.js";
import { registerGestaoFonteRoutes } from "../../../src/infrastructure/http/gestao-fonte-http.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { MemoryGestaoFonteStore } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-fonte.js";
import { PersonaV2Error, type Source } from "../../../src/domain/persona-v2/model.js";
import { sourceProof } from "../../helpers/persona-v2-training.js";
import { isSourceConfirmationBody } from "../../../src/application/persona-v2/source-registration.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));
const personaId = randomUUID();
const ownerId = randomUUID();
const agentId = randomUUID();
const filial = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";

function app() {
  const sources: Source[] = [];
  const store = new MemoryGestaoFonteStore(sources);
  const addSource = vi.fn(async (_session: string, _input: unknown): Promise<unknown> => {
    throw new Error("variante antiga não deveria consumir a prévia");
  });
  const cadastro = new GestaoFonteCadastro({
    now: () => new Date(),
    crypto,
    hubOrigin: "https://hub.fixture.test",
    sourceVerifier: {
      async verify() {
        const discovered = sourceProof({ database: "vendas_sul", dialect: "mssql" });
        return {
          database: discovered.database,
          dialect: "mssql" as const,
          identityHash: discovered.identityHash,
          verifiedAt: discovered.verifiedAt,
          clientId: filial,
          active: true,
        };
      },
    },
    store,
    validateSession: async () => ({
      owner: { id: ownerId, hubOrigin: "https://hub.fixture.test", hubClientId: "owner" },
      accessToken: "jwt",
      expiresAt: new Date(Date.now() + 60_000),
    }),
    loadPersona: async () => ({
      id: personaId,
      ownerId,
      name: "Fixture",
      specialty: "SQL",
      instructions: "",
      active: true,
      authorizationVersion: 1,
    }),
    listSources: async () => sources,
    sourceClientId: async (persona, fonteId) =>
      (await store.sourceClient(persona, fonteId))?.hubClientId ?? null,
  });
  const server = express();
  server.use(express.json());
  registerGestaoFonteRoutes(server, {
    cadastro,
    administration: { addSource },
    session: () => "session",
  });
  server.use(
    (error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (error instanceof PersonaV2Error) {
        res.status(error.code === "AUTHORIZATION_DENIED" ? 403 : 409).json({
          error: { code: error.hint ?? error.code, message: error.message },
        });
        return;
      }
      next(error);
    },
  );
  return { server, addSource };
}

describe("rotas HTTP de cadastro M04", () => {
  it("expõe o contrato que W02 consome e ramifica POST fontes", async () => {
    expect(GESTAO_FONTE_ROTAS.verificar).toContain("/fontes/verificar");
    expect(GESTAO_FONTE_PATHS.confirmar(personaId)).toBe(`/api/admin/personas/${personaId}/fontes`);
    const { server, addSource } = app();
    const attemptId = randomUUID();
    const verify = await request(server).post(GESTAO_FONTE_PATHS.verificar(personaId)).send({
      attemptId,
      accountRef: "account-filial-sul",
      expectedClientId: filial,
      agentId,
      name: "Vendas",
      purpose: "Consulta",
      environment: "test",
      dialect: "mssql",
      email: "filial@fixture.test",
      password: "secret",
      clientToken: "tech",
      sessionKind: "responsible",
      accountLabel: "Filial Sul",
      agentName: "Vendas",
    });
    expect(verify.status).toBe(200);
    expect(verify.body.status).toBe("preview");
    expect(verify.body.preview.previewRef).toBeTruthy();
    const listed = await request(server).get(GESTAO_FONTE_PATHS.tentativas(personaId));
    expect(listed.body.tentativas[0]?.attemptId).toBe(attemptId);
    const confirmBody = {
      attemptId,
      previewRef: verify.body.preview.previewRef,
      expectedRevision: verify.body.preview.revision,
      confirmed: true,
    };
    expect(isSourceConfirmationBody(confirmBody)).toBe(true);
    const saved = await request(server)
      .post(GESTAO_FONTE_PATHS.confirmar(personaId))
      .send(confirmBody);
    expect(saved.status).toBe(200);
    expect(saved.body.status).toBe("saved");
    expect(addSource).not.toHaveBeenCalled();
    const read = await request(server).get(GESTAO_FONTE_PATHS.tentativa(personaId, attemptId));
    expect(read.body.status).toBe("saved");
  });

  it("variante antiga de POST fontes não consome tentativa protegida", async () => {
    const { server, addSource } = app();
    addSource.mockImplementation(async () => ({ id: "legacy-source" }));
    const attemptId = randomUUID();
    await request(server).post(GESTAO_FONTE_PATHS.verificar(personaId)).send({
      attemptId,
      accountRef: "account-filial-sul",
      expectedClientId: filial,
      agentId,
      name: "Vendas",
      purpose: "Consulta",
      environment: "test",
      dialect: "mssql",
      email: "filial@fixture.test",
      password: "secret",
      clientToken: "tech",
      sessionKind: "responsible",
    });
    const legacy = await request(server).post(GESTAO_FONTE_PATHS.confirmar(personaId)).send({
      name: "Vendas",
      purpose: "Consulta",
      environment: "test",
      agentId,
      dialect: "mssql",
      email: "filial@fixture.test",
      password: "secret",
      clientToken: "tech",
    });
    expect(legacy.status).toBe(201);
    expect(legacy.body.fonte).toEqual({ id: "legacy-source" });
    const protectedAttempt = await request(server).get(
      GESTAO_FONTE_PATHS.tentativa(personaId, attemptId),
    );
    expect(protectedAttempt.body.status).toBe("preview");
  });
});
