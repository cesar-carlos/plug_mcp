import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ManagementGrantService,
  type ManagementGrantIssueInput,
} from "../../../src/application/persona-v2/gestao/grant-service.js";
import { isJwtLike } from "../../../src/application/persona-v2/gestao/grant-proof.js";
import {
  consentGrantsZero,
  presentManagementGrant,
} from "../../../src/application/persona-v2/gestao/grant-presentation.js";
import type { GestaoPrincipalSnapshot } from "../../../src/domain/ports/gestao-grant.port.js";
import {
  MemoryGestaoGrantStore,
  MemoryGestaoPrincipalStore,
} from "../../../src/infrastructure/persistence/memory/memory-gestao-grants.js";
import type { H03ConsentimentoV1 } from "../../../src/application/persona-v2/gestao/h03-contract.js";

const ORIGIN = "https://mcp.example.test";
const now = new Date("2026-12-22T22:00:00.000-04:00");
const expiresAt = new Date("2027-01-22T22:00:00.000-04:00");

const snapshot = (
  overrides: Partial<GestaoPrincipalSnapshot> &
    Pick<GestaoPrincipalSnapshot, "principalType" | "principalId">,
): GestaoPrincipalSnapshot => ({
  status: "active",
  role: overrides.principalType === "client" ? "client" : "user",
  authorityVersion: 1,
  credentialsUpdatedAt: now,
  ...overrides,
});

const issueInput = (
  overrides: Partial<ManagementGrantIssueInput> &
    Pick<ManagementGrantIssueInput, "principalType" | "principalId" | "profile">,
): ManagementGrantIssueInput => ({
  attemptId: randomUUID(),
  personaId: overrides.profile === "client" ? randomUUID() : null,
  origin: ORIGIN,
  actions: ["consultar"],
  agentIds: [],
  expiresAt,
  authorityVersion: 1,
  credentialsUpdatedAt: now,
  bindingRevision: 2,
  actor: "human_session",
  ...overrides,
});

const setup = (
  origins: ReadonlySet<string> = new Set([ORIGIN]),
): {
  grants: MemoryGestaoGrantStore;
  principals: MemoryGestaoPrincipalStore;
  service: ManagementGrantService;
} => {
  const grants = new MemoryGestaoGrantStore();
  const principals = new MemoryGestaoPrincipalStore();
  const service = new ManagementGrantService(grants, principals, origins, () => now);
  return { grants, principals, service };
};

describe("T01 ManagementGrantService", () => {
  it("H03 separa cadastros do proprietário e vínculos por agente e não amplia concessões antigas", async () => {
    const { service, principals } = setup();
    const principalId = randomUUID(),
      agentId = randomUUID();
    const user = { principalId, principalType: "user" as const, profile: "owner" as const };
    const clientId = randomUUID();
    principals.put(snapshot({ ...user, role: "admin" }));
    principals.put(snapshot({ principalType: "client", principalId: clientId }));
    const actions = ["consultar", "consultar_clientes", "consultar_vinculos"];
    const agentIds = [agentId];
    for (const input of [
      issueInput({ ...user, profile: "admin", actions, agentIds }),
      issueInput({ ...user, actions, agentIds: [] }),
      issueInput({ ...user, actions: ["consultar_vinculos"], agentIds }),
      issueInput({ ...user, actions, agentIds, personaId: randomUUID() }),
      issueInput({
        principalType: "client",
        principalId: clientId,
        profile: "client",
        actions,
        agentIds,
      }),
    ])
      expect((await service.issue(input)).ok).toBe(false);
    for (const full of [false, true]) {
      const result = await service.issue(
        issueInput({ ...user, actions: full ? actions : ["consultar"], agentIds }),
      );
      if (!result.ok) throw Error("sem prova");
      const presentation = {
        proof: result.value.proof,
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId: null,
      };
      const check = async (
        action: "consultar_clientes" | "consultar_vinculos",
        id: string | null,
      ) => (await service.authorize(presentation, { action, clientId: null, agentId: id })).ok;
      expect(await check("consultar_clientes", null)).toBe(full);
      expect(await check("consultar_clientes", agentId)).toBe(false);
      expect(await check("consultar_vinculos", agentId)).toBe(full);
      expect(await check("consultar_vinculos", null)).toBe(false);
      expect(await check("consultar_vinculos", randomUUID())).toBe(false);
    }
  });
  it("V03: Matriz may request a new id, Sul only the selected agent, Norte only follows", async () => {
    const { service, principals } = setup();
    const matrizId = randomUUID();
    const sulId = randomUUID();
    const norteId = randomUUID();
    const agentA = randomUUID();
    const agentB = randomUUID();
    const agentNew = randomUUID();
    const matrizPersona = randomUUID();
    const sulPersona = randomUUID();
    const nortePersona = randomUUID();
    principals.put(snapshot({ principalType: "client", principalId: matrizId }));
    principals.put(snapshot({ principalType: "client", principalId: sulId }));
    principals.put(snapshot({ principalType: "client", principalId: norteId }));

    const matriz = await service.issue(
      issueInput({
        profile: "client",
        principalType: "client",
        principalId: matrizId,
        personaId: matrizPersona,
        actions: ["consultar", "primeiro_pedido_novo_id"],
        agentIds: [],
      }),
    );
    const sul = await service.issue(
      issueInput({
        profile: "client",
        principalType: "client",
        principalId: sulId,
        personaId: sulPersona,
        actions: ["consultar", "primeiro_pedido_selecionados"],
        agentIds: [agentA],
      }),
    );
    const norte = await service.issue(
      issueInput({
        profile: "client",
        principalType: "client",
        principalId: norteId,
        personaId: nortePersona,
        actions: ["consultar"],
        agentIds: [agentA],
      }),
    );
    expect(matriz.ok && sul.ok && norte.ok).toBe(true);
    if (!matriz.ok || !sul.ok || !norte.ok) {
      return;
    }

    const matrizNew = await service.authorize(
      {
        proof: matriz.value.proof,
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId: matrizPersona,
      },
      {
        action: "primeiro_pedido_novo_id",
        clientId: matrizId,
        agentId: agentNew,
        agentIds: [agentNew],
      },
    );
    expect(matrizNew.ok).toBe(true);

    const sulOutside = await service.authorize(
      {
        proof: sul.value.proof,
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId: sulPersona,
      },
      {
        action: "primeiro_pedido_selecionados",
        clientId: sulId,
        agentId: agentB,
        agentIds: [agentB],
      },
    );
    expect(sulOutside.ok).toBe(false);

    const norteSend = await service.authorize(
      {
        proof: norte.value.proof,
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId: nortePersona,
      },
      {
        action: "primeiro_pedido_selecionados",
        clientId: norteId,
        agentId: agentA,
        agentIds: [agentA],
      },
    );
    expect(norteSend.ok).toBe(false);

    const omittedAccount = await service.authorize(
      {
        proof: sul.value.proof,
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId: sulPersona,
      },
      {
        action: "primeiro_pedido_selecionados",
        clientId: null,
        agentId: agentA,
        agentIds: [agentA],
      },
    );
    expect(omittedAccount.ok).toBe(false);
  });

  it("V07: empty selectedGrantIds is zero; omit is not empty; JWT is refused", async () => {
    const { service, principals } = setup();
    const clientId = randomUUID();
    const personaId = randomUUID();
    const agentA = randomUUID();
    principals.put(snapshot({ principalType: "client", principalId: clientId }));
    const issued = await service.issue(
      issueInput({
        profile: "client",
        principalType: "client",
        principalId: clientId,
        personaId,
        actions: ["consultar"],
        agentIds: [agentA],
      }),
    );
    expect(issued.ok).toBe(true);
    if (!issued.ok) {
      return;
    }
    const consent: H03ConsentimentoV1 = {
      connectionId: randomUUID(),
      perfil: "cliente",
      personaId,
      selectedGrantIds: [],
      grants: [issued.value.grant],
    };
    expect(consentGrantsZero(null)).toBe(false);
    expect(consentGrantsZero(consent)).toBe(true);
    expect(consentGrantsZero({ ...consent, selectedGrantIds: [issued.value.grantId] })).toBe(false);
    const withEmpty = presentManagementGrant({
      proof: issued.value.proof,
      origin: ORIGIN,
      authorityVersion: 1,
      credentialsUpdatedAt: now,
      personaId,
      consent,
    });
    expect(withEmpty.selectedGrantIds).toEqual([]);
    const emptyDenied = await service.authorize(withEmpty, {
      action: "consultar",
      clientId,
      agentId: agentA,
    });
    expect(emptyDenied.ok).toBe(false);

    const omitted = presentManagementGrant({
      proof: issued.value.proof,
      origin: ORIGIN,
      authorityVersion: 1,
      credentialsUpdatedAt: now,
      personaId,
      consent: null,
    });
    expect(omitted.selectedGrantIds).toBeUndefined();
    const omittedOk = await service.authorize(omitted, {
      action: "consultar",
      clientId,
      agentId: agentA,
    });
    expect(omittedOk.ok).toBe(true);

    const jwt = await service.authorize(
      {
        proof: "aaa.bbb.ccc",
        origin: ORIGIN,
        authorityVersion: 1,
        credentialsUpdatedAt: now,
        personaId,
      },
      { action: "consultar", clientId, agentId: agentA },
    );
    expect(jwt.ok).toBe(false);
    expect(isJwtLike("aaa.bbb.ccc")).toBe(true);
  });

  it("replays the same attemptId without a new secret; GET never returns the proof", async () => {
    const { service, principals } = setup();
    const clientId = randomUUID();
    const personaId = randomUUID();
    const agentA = randomUUID();
    const attemptId = randomUUID();
    principals.put(snapshot({ principalType: "client", principalId: clientId }));
    const input = issueInput({
      attemptId,
      profile: "client",
      principalType: "client",
      principalId: clientId,
      personaId,
      actions: ["consultar"],
      agentIds: [agentA],
    });
    const first = await service.issue(input);
    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }
    expect(first.value.proof.startsWith("mgv1_")).toBe(true);
    const listed = await service.listPublic("client", clientId);
    expect(JSON.stringify(listed)).not.toContain(first.value.proof);

    const replay = await service.issue(input);
    expect(replay.ok).toBe(true);
    if (!replay.ok) {
      return;
    }
    expect(replay.value.grantId).toBe(first.value.grantId);
    expect(replay.value.proof).toBe("");
    const lost = await service.readAttempt(attemptId);
    expect(lost?.grantId).toBe(first.value.grantId);
    expect(JSON.stringify(lost)).not.toContain(first.value.proof);
  });

  it("refuses issue and authorize when MCP origins are empty until P00 injects them", async () => {
    const principals = new MemoryGestaoPrincipalStore();
    const empty = new ManagementGrantService(
      new MemoryGestaoGrantStore(),
      principals,
      new Set(),
      () => now,
    );
    const clientId = randomUUID();
    principals.put(snapshot({ principalType: "client", principalId: clientId }));
    const issued = await empty.issue(
      issueInput({
        profile: "client",
        principalType: "client",
        principalId: clientId,
        personaId: randomUUID(),
      }),
    );
    expect(issued.ok).toBe(false);
  });
});
