import { randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { SourceContributions } from "../../../src/application/persona-v2/gestao/source-contributions.js";
import { PERSONA_V2_INSTRUCTIONS } from "../../../src/application/persona-v2/runtime-instructions.js";
import { PersonaV2Error } from "../../../src/domain/persona-v2/model.js";
import type {
  PersonaServices,
  AdministrativeSession,
  SourceVerificationPort,
} from "../../../src/domain/ports/persona-v2.port.js";
import type { PersonaAdministration } from "../../../src/application/persona-v2/administration.js";
import type { PersonaSetup } from "../../../src/domain/ports/persona-security.port.js";

async function fixture() {
  let now = Date.now();
  const ownerId = randomUUID(),
    clientId = randomUUID(),
    agentId = randomUUID();
  const sessions = new Map<string, AdministrativeSession>();
  for (const key of ["owner", "owner2", "source", "stranger"]) {
    sessions.set(key, {
      owner: {
        id: key.startsWith("owner") ? ownerId : randomUUID(),
        hubClientId: key === "source" ? clientId : randomUUID(),
        hubOrigin: "https://hub.test",
      },
      accessToken: "fixture",
      expiresAt: new Date(now + 300000),
    });
  }
  const setup: PersonaSetup = {
    hash: "test",
    csrfHash: "test",
    purpose: "source_create",
    consumedAt: null,
    delegationVersion: 1,
    identity: {
      personaId: randomUUID(),
      tokenId: randomUUID(),
      personaVersion: 1,
      tokenVersion: 1,
    },
    approvedAccess: {
      accountRef: randomUUID(),
      agentId,
      clientId,
      roundId: randomUUID(),
      requestId: randomUUID(),
      revision: 1,
      localGrantId: randomUUID(),
    },
    expiresAt: new Date(now + 200000),
  };
  const verified = {
    clientId,
    active: true,
    dialect: "mssql" as const,
    database: "vendas",
    identityHash: "a".repeat(64),
    verifiedAt: new Date(now).toISOString(),
  };
  const verify = vi.fn<SourceVerificationPort["verify"]>().mockResolvedValue(verified);
  const service = {
    sessions: { find: (id: string) => sessions.get(id) ?? null },
    now: () => new Date(now),
    sourceVerifier: { verify },
    crypto: { randomId: randomUUID, encrypt: () => "encrypted" },
  } as unknown as PersonaServices;
  const validateSession = vi.fn(async (id: string) => {
    const value = sessions.get(id);
    if (!value) throw new Error("Sessão revogada");
    return value;
  });
  const addSource = vi.fn();
  const admin = {
    validateSession,
    listSources: async () => [],
    addSource,
  } as unknown as PersonaAdministration;
  const check = vi.fn(async () => "Comercial");
  const requests = new SourceContributions(service, admin, check, () => {
    throw new Error("commit inesperado");
  });
  await requests.invite(setup, ownerId, {
    name: "Vendas",
    environment: "test",
    purpose: "Compras",
    agentId,
    dialect: "mssql",
    confirmed: "invite",
  });
  const { id } = (await requests.list("source")).items[0]!;
  const authorize = {
    step: "authorize",
    id,
    confirmed: true,
    email: "source@fixture.test",
    password: "senha",
    clientToken: "segredo",
  };
  return {
    requests,
    authorize,
    verify,
    verified,
    check,
    sessions,
    addSource,
    validateSession,
    expire: () => {
      now += 201000;
    },
  };
}

describe("Contribuição da conta da fonte", () => {
  it("uma sessão revogada da fonte não encerra a sessão do responsável", async () => {
    const { requests, authorize, validateSession, addSource } = await fixture();
    await requests.act("source", authorize);
    const view = (await requests.list("owner")).items[0]!;
    const original = validateSession.getMockImplementation()!;
    validateSession.mockImplementation(async (id) => {
      if (id === "source") throw new PersonaV2Error("ADMIN_SESSION_EXPIRED", "Sessão expirada.");
      return original(id);
    });
    await expect(
      requests.act("owner", { step: "confirm", id: view.id, review: view.review, confirmed: true }),
    ).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
    expect(addSource).not.toHaveBeenCalled();
  });
  it("orienta cada titular ao próprio console sem repassar o link pela IA", () => {
    expect(PERSONA_V2_INSTRUCTIONS).toContain("Minhas contas → Conexões entre contas");
    expect(PERSONA_V2_INSTRUCTIONS).toContain("Nunca encaminhe o link ao titular adicional");
  });
  it("oculta o convite de terceiros e recusa prova de outra conta", async () => {
    const { requests, authorize, verify, verified } = await fixture();
    expect((await requests.list("stranger")).items).toEqual([]);
    await expect(requests.act("stranger", authorize)).rejects.toThrow();
    expect(verify).not.toHaveBeenCalled();
    verify.mockResolvedValueOnce({ ...verified, clientId: randomUUID() });
    await expect(requests.act("source", authorize)).rejects.toThrow();
    expect((await requests.list("owner")).items[0]).toMatchObject({ ready: false });
  });
  it("nega a prévia quando a concessão é revogada durante a prova", async () => {
    const { requests, authorize, verify, verified, check } = await fixture();
    verify.mockImplementationOnce(async () => {
      check.mockRejectedValue(new Error("revogada"));
      return verified;
    });
    await expect(requests.act("source", authorize)).rejects.toThrow("revogada");
    expect((await requests.list("owner")).items).toEqual([]);
  });
  it("não aceita duas autorizações simultâneas para o mesmo convite", async () => {
    const { requests, authorize, verify } = await fixture();
    const results = await Promise.allSettled([
      requests.act("source", authorize),
      requests.act("source", authorize),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(verify).toHaveBeenCalledTimes(1);
    requests.logout("source");
  });
  it.each(["source", "owner", "expiry", "revoked"])(
    "protege a revisão na troca de sessão e no encerramento %s",
    async (mode) => {
      const { requests, authorize, sessions, addSource, expire } = await fixture();
      await requests.act("source", authorize);
      const view = (await requests.list("owner")).items[0]!;
      expect(JSON.stringify(view)).not.toMatch(/segredo|senha|encrypted|source@fixture/);
      const cmd = { step: "confirm", confirmed: true, id: view.id, review: view.review };
      await expect(requests.act("owner2", cmd)).rejects.toThrow();
      if (mode === "expiry") expire();
      else if (mode === "revoked") sessions.delete("source");
      else requests.logout(mode);
      await expect(requests.act("owner", cmd)).rejects.toThrow();
      expect(addSource).not.toHaveBeenCalled();
      expect((await requests.list("owner")).items).toEqual([]);
    },
  );
});
