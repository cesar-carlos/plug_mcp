import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GestaoFonteCadastro } from "../../../src/application/persona-v2/gestao-fonte-cadastro.js";
import {
  sourceConfirmationSchema,
  sourceVerifySchema,
} from "../../../src/application/persona-v2/source-registration.js";
import { GESTAO_PREVIEW_TTL_MS } from "../../../src/domain/persona-v2/gestao-persistence.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { MemoryGestaoFonteStore } from "../../../src/infrastructure/persistence/persona-v2/memory-gestao-fonte.js";
import { PersonaV2Error, type Persona, type Source } from "../../../src/domain/persona-v2/model.js";
import type {
  SourceVerificationPort,
  VerifiedSource,
} from "../../../src/domain/ports/persona-v2.port.js";
import { sourceProof } from "../../helpers/persona-v2-training.js";

const crypto = new NodeCryptoAdapter("a".repeat(64));
const ownerId = randomUUID();
const personaId = randomUUID();
const agentId = randomUUID();
const filial = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const matriz = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const persona: Persona = {
  id: personaId,
  ownerId,
  name: "Matriz comercial",
  specialty: "Vendas",
  instructions: "Fixture",
  active: true,
  authorizationVersion: 1,
};

function proof(clientId: string, identity = "f".repeat(64)): VerifiedSource {
  const discovered = sourceProof({ database: "vendas_sul", dialect: "mssql" });
  return {
    database: discovered.database,
    dialect: "mssql",
    identityHash: identity,
    verifiedAt: discovered.verifiedAt,
    clientId,
    active: true,
  };
}

function body(attemptId: string, extra: Record<string, unknown> = {}) {
  return sourceVerifySchema.parse({
    attemptId,
    accountRef: "account-filial-sul",
    expectedClientId: filial,
    agentId,
    name: "Vendas",
    purpose: "Consulta de vendas da filial",
    environment: "produção",
    dialect: "mssql",
    email: "filial@fixture.test",
    password: "secret",
    clientToken: "tech-token",
    sessionKind: "responsible",
    accountLabel: "Filial Sul",
    agentName: "Vendas",
    ...extra,
  });
}

function fixture(options?: {
  clientId?: string;
  access?: "approved" | "revoked" | "pending";
  identity?: string;
  failAfterLogin?: boolean;
  now?: () => Date;
}) {
  const sources: Source[] = [];
  const store = new MemoryGestaoFonteStore(sources);
  const clients = new Map<string, string>();
  let clientId = options?.clientId ?? filial;
  let access = options?.access ?? "approved";
  const identity = options?.identity ?? "f".repeat(64);
  const verifier: SourceVerificationPort = {
    async verify(input) {
      if (options?.failAfterLogin) {
        throw new Error("hub interrupted");
      }
      if (access === "revoked") {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "Acesso ao agente foi revogado.", {
          hint: "ACCESS_REVOKED",
        });
      }
      if (access === "pending") {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "pendente", { hint: "ACCESS_PENDING" });
      }
      if (input.expectedClientId && input.expectedClientId !== clientId) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "conta", {
          authorizationReason: "identity_invalid",
          hint: "SOURCE_ACCOUNT_MISMATCH",
        });
      }
      return proof(clientId, identity);
    },
  };
  const session = {
    owner: { id: ownerId, hubOrigin: "https://hub.fixture.test", hubClientId: "owner" },
    accessToken: "owner-jwt",
    expiresAt: new Date(Date.now() + 15 * 60_000),
  };
  const cadastro = new GestaoFonteCadastro({
    now: options?.now ?? (() => new Date()),
    crypto,
    hubOrigin: "https://hub.fixture.test",
    sourceVerifier: verifier,
    store,
    validateSession: async () => session,
    loadPersona: async (id) => (id === personaId ? persona : null),
    listSources: async () => sources,
    sourceClientId: async (persona, fonteId) =>
      (await store.sourceClient(persona, fonteId))?.hubClientId ?? clients.get(fonteId) ?? null,
  });
  return {
    cadastro,
    store,
    sources,
    clients,
    setClient: (id: string) => {
      clientId = id;
    },
    setAccess: (state: "approved" | "revoked" | "pending") => {
      access = state;
    },
  };
}

describe("M04 cadastro de fonte", () => {
  it("V06: credencial válida da conta errada não grava e hash igual não troca a conta", async () => {
    const { cadastro, sources } = fixture({ clientId: matriz });
    const attemptId = randomUUID();
    const result = await cadastro.verify("session", personaId, body(attemptId));
    expect(result.status).toBe("wrong_account");
    expect(sources).toHaveLength(0);
    expect(JSON.stringify(result)).not.toContain("secret");
    const sourcesSameHash: Source[] = [];
    const store = new MemoryGestaoFonteStore(sourcesSameHash);
    let loginClient = filial;
    const swapped = new GestaoFonteCadastro({
      now: () => new Date(),
      crypto,
      hubOrigin: "https://hub.fixture.test",
      sourceVerifier: {
        async verify() {
          return proof(loginClient);
        },
      },
      store,
      validateSession: async () => ({
        owner: { id: ownerId, hubOrigin: "https://hub.fixture.test", hubClientId: "owner" },
        accessToken: "owner-jwt",
        expiresAt: new Date(Date.now() + 15 * 60_000),
      }),
      loadPersona: async () => persona,
      listSources: async () => sourcesSameHash,
      sourceClientId: async () => null,
    });
    const previewId = randomUUID();
    const preview = await swapped.verify("session", personaId, body(previewId));
    loginClient = matriz;
    await expect(
      swapped.confirm(
        "session",
        personaId,
        sourceConfirmationSchema.parse({
          attemptId: previewId,
          previewRef: preview.preview!.previewRef,
          expectedRevision: preview.preview!.revision,
          confirmed: true,
        }),
      ),
    ).rejects.toMatchObject({ code: "STALE_AUTHORIZATION" });
    expect(sourcesSameHash).toHaveLength(0);
  });

  it("V06: revogação conhecida antes de confirmar impede a gravação", async () => {
    const { cadastro, sources, setAccess } = fixture();
    const attemptId = randomUUID();
    const preview = await cadastro.verify("session", personaId, body(attemptId));
    expect(preview.status).toBe("preview");
    expect(preview.preview).toBeDefined();
    setAccess("revoked");
    const confirmed = await cadastro.confirm(
      "session",
      personaId,
      sourceConfirmationSchema.parse({
        attemptId,
        previewRef: preview.preview!.previewRef,
        expectedRevision: preview.preview!.revision,
        confirmed: true,
      }),
    );
    expect(confirmed.status).toBe("revoked");
    expect(sources).toHaveLength(0);
  });

  it("V06: duas confirmações da mesma prévia gravam uma fonte; duas bases no mesmo agente permanecem distintas", async () => {
    const first = fixture();
    const attemptId = randomUUID();
    const preview = await first.cadastro.verify("session", personaId, body(attemptId));
    const commit = {
      attemptId,
      previewRef: preview.preview!.previewRef,
      expectedRevision: preview.preview!.revision,
      confirmed: true as const,
    };
    const [a, b] = await Promise.all([
      first.cadastro.confirm("session", personaId, commit),
      first.cadastro.confirm("session", personaId, commit),
    ]);
    const saved = [a, b].filter((item) => item.status === "saved");
    expect(saved.length).toBeGreaterThanOrEqual(1);
    expect(first.sources).toHaveLength(1);
    expect(saved[0]?.fonte?.authorizationVersion).toBe(1);
    const other = fixture({ identity: "a".repeat(64) });
    other.sources.push(...first.sources);
    const secondAttempt = randomUUID();
    const secondPreview = await other.cadastro.verify(
      "session",
      personaId,
      body(secondAttempt, { name: "Fiscal", purpose: "Consulta fiscal da filial" }),
    );
    expect(secondPreview.status).toBe("preview");
    const second = await other.cadastro.confirm(
      "session",
      personaId,
      sourceConfirmationSchema.parse({
        attemptId: secondAttempt,
        previewRef: secondPreview.preview!.previewRef,
        expectedRevision: secondPreview.preview!.revision,
        confirmed: true,
      }),
    );
    expect(second.status).toBe("saved");
    expect(other.sources).toHaveLength(2);
  });

  it("V10: cadastro não publica, não concede e nomes iguais não provam duplicidade", async () => {
    const { cadastro, sources, store } = fixture();
    const attemptId = randomUUID();
    const preview = await cadastro.verify("session", personaId, body(attemptId));
    const saved = await cadastro.confirm(
      "session",
      personaId,
      sourceConfirmationSchema.parse({
        attemptId,
        previewRef: preview.preview!.previewRef,
        expectedRevision: preview.preview!.revision,
        confirmed: true,
      }),
    );
    expect(saved.status).toBe("saved");
    expect(saved.fonte).toMatchObject({ active: true });
    expect(saved.preview).toBeUndefined();
    expect(store.audit).toEqual([{ fonteId: saved.sourceId, evento: "source.created" }]);
    const receipt = await cadastro.readAttempt("session", personaId, attemptId);
    expect(receipt.status).toBe("saved");
    expect(JSON.stringify(receipt)).not.toMatch(/secret|tech-token|filial@fixture/);
    const namesake = await cadastro.verify(
      "session",
      personaId,
      body(randomUUID(), {
        purpose: "Outro uso da mesma base",
        email: "filial@fixture.test",
      }),
    );
    expect(namesake.status).toBe("preview");
    expect(namesake.preview?.similar).toHaveLength(1);
    expect(sources).toHaveLength(1);
  });

  it("V22/V24: interrupção marca incerto; GET por tentativa e lista; perfil errado não lê", async () => {
    const { cadastro } = fixture({ failAfterLogin: true });
    const attemptId = randomUUID();
    const interrupted = await cadastro.verify("session", personaId, body(attemptId));
    expect(interrupted.status).toBe("uncertain");
    const listed = await cadastro.listAttempts("session", personaId);
    expect(listed.map((item) => item.attemptId)).toContain(attemptId);
    const other = new GestaoFonteCadastro({
      now: () => new Date(),
      crypto,
      hubOrigin: "https://hub.fixture.test",
      sourceVerifier: { verify: async () => proof(filial) },
      store: new MemoryGestaoFonteStore(),
      validateSession: async () => ({
        owner: { id: randomUUID(), hubOrigin: "https://hub.fixture.test", hubClientId: "other" },
        accessToken: "other",
        expiresAt: new Date(Date.now() + 60_000),
      }),
      loadPersona: async () => persona,
      listSources: async () => [],
      sourceClientId: async () => null,
    });
    await expect(other.readAttempt("session", personaId, attemptId)).rejects.toMatchObject({
      code: "AUTHORIZATION_DENIED",
    });
  });

  it("V24: variante antiga não consome a prévia protegida; sucesso impede reenvio da mesma tentativa", async () => {
    const { cadastro, sources } = fixture();
    const attemptId = randomUUID();
    const preview = await cadastro.verify("session", personaId, body(attemptId));
    expect(sourceConfirmationSchema.safeParse(body(attemptId)).success).toBe(false);
    expect(preview.status).toBe("preview");
    const saved = await cadastro.confirm(
      "session",
      personaId,
      sourceConfirmationSchema.parse({
        attemptId,
        previewRef: preview.preview!.previewRef,
        expectedRevision: preview.preview!.revision,
        confirmed: true,
      }),
    );
    expect(saved.status).toBe("saved");
    const replay = await cadastro.confirm(
      "session",
      personaId,
      sourceConfirmationSchema.parse({
        attemptId,
        previewRef: preview.preview!.previewRef,
        expectedRevision: preview.preview!.revision,
        confirmed: true,
      }),
    );
    expect(replay.status).toBe("saved");
    expect(replay.sourceId).toBe(saved.sourceId);
    expect(sources).toHaveLength(1);
  });

  it("V22: falha no meio da transação não deixa fonte sem comprovante e o replay devolve incerto", async () => {
    const { cadastro, sources, store } = fixture();
    const attemptId = randomUUID();
    const preview = await cadastro.verify("session", personaId, body(attemptId));
    store.failOnceAfterPersistingSource = true;
    const interrupted = await cadastro.confirm(
      "session",
      personaId,
      sourceConfirmationSchema.parse({
        attemptId,
        previewRef: preview.preview!.previewRef,
        expectedRevision: preview.preview!.revision,
        confirmed: true,
      }),
    );
    expect(interrupted.status).toBe("uncertain");
    expect(sources).toHaveLength(0);
    expect(store.audit).toHaveLength(0);
    expect(await store.peekPreviewSecrets(preview.preview!.previewRef)).toBeTruthy();
    expect((await store.preview(preview.preview!.previewRef, personaId))?.consumedAt).toBeNull();
    const replay = await cadastro.confirm(
      "session",
      personaId,
      sourceConfirmationSchema.parse({
        attemptId,
        previewRef: preview.preview!.previewRef,
        expectedRevision: preview.preview!.revision,
        confirmed: true,
      }),
    );
    expect(replay.status).toBe("uncertain");
    expect(replay.sourceId).toBeUndefined();
    expect(sources).toHaveLength(0);
    const listed = await cadastro.listAttempts("session", personaId);
    expect(listed.find((item) => item.attemptId === attemptId)?.status).toBe("uncertain");
  });

  it("V06: prévia de 15 minutos expirada não grava a fonte", async () => {
    let now = new Date("2026-12-22T12:00:00.000Z");
    const { cadastro, sources } = fixture({ now: () => now });
    const attemptId = randomUUID();
    const preview = await cadastro.verify("session", personaId, body(attemptId));
    expect(preview.status).toBe("preview");
    expect(new Date(preview.preview!.expiresAt).getTime() - now.getTime()).toBe(
      GESTAO_PREVIEW_TTL_MS,
    );
    now = new Date(now.getTime() + GESTAO_PREVIEW_TTL_MS + 1);
    await expect(
      cadastro.confirm(
        "session",
        personaId,
        sourceConfirmationSchema.parse({
          attemptId,
          previewRef: preview.preview!.previewRef,
          expectedRevision: preview.preview!.revision,
          confirmed: true,
        }),
      ),
    ).rejects.toMatchObject({ code: "OPERATION_EXPIRED" });
    expect(sources).toHaveLength(0);
  });
});
