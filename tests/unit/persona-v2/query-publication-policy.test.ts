import { expect, it, vi } from "vitest";
import { DomainError } from "../../../src/domain/errors/domain-error.js";
import { PersonaCatalog } from "../../../src/application/persona-v2/catalog.js";
import type { PersonaAdministration } from "../../../src/application/persona-v2/administration.js";
import type {
  PersonaServices,
  PersonaTransaction,
} from "../../../src/domain/ports/persona-v2.port.js";
import type { TrainingCase } from "../../../src/domain/persona-v2/catalog.js";
import { NodeCryptoAdapter } from "../../../src/infrastructure/crypto/node-crypto.adapter.js";
import { queryTraining, trainingSource } from "../../helpers/persona-v2-training.js";

function setup() {
  let cases: TrainingCase[] = [];
  const approvedReport = vi.fn(async () => false);
  const savePreview = vi.fn();
  const reports = vi.fn<() => Promise<unknown[]>>(async () => []);
  const listSources = vi.fn(async () => [trainingSource]);
  const draft = {
    id: "skill",
    personaId: trainingSource.personaId,
    slug: "orders",
    name: "Total",
    kind: "consulta",
    revision: 3,
    activePublicationId: null,
    training: {
      ...queryTraining(),
      sqlModel: "SELECT SUM(p.amount) AS total FROM orders p WHERE p.id > :minimum",
    },
  };
  const findPersona = vi.fn(async () => ({
    active: true,
    ownerId: "owner",
    authorizationVersion: 1,
  }));
  const tx = {
    findPersona,
    setAdministrativeActor: async () => undefined,
    listSources,
    knowledgeMaintenance: {
      reviewPlan: async () => ({ dueAt: "2027-01-01T00:00:00Z" }),
      bindReviewPlan: vi.fn(),
    },
    catalog: {
      list: async () => [{ ...draft, id: "other", activePublicationId: "pub-other" }],
      publication: async () => ({
        id: "pub-other",
        revision: 2,
        suspendedAt: null,
        package: {
          format: "persona-query-v2",
          sourceId: trainingSource.id,
          training: {
            ...draft.training,
            columns: draft.training.columns.map((c) => ({ ...c, uses: ["filtro"] })),
          },
        },
      }),
      find: async () => draft,
      cases: async () => cases,
      reports,
      approvedReport,
      savePreview,
    },
  } as unknown as PersonaTransaction;
  const services = {
    crypto: new NodeCryptoAdapter("a".repeat(64)),
    now: () => new Date("2026-10-30T12:00:00Z"),
    repository: {
      transaction: async (_locks: unknown, action: (tx: PersonaTransaction) => Promise<unknown>) =>
        action(tx),
    },
  } as unknown as PersonaServices;
  const administration = {
    validateSession: async () => ({ owner: { id: "owner" } }),
  } as unknown as PersonaAdministration;
  const catalog = new PersonaCatalog(services, administration);
  const preview = () => catalog.preview("session", trainingSource.personaId, draft.id);
  const read = () => catalog.queryTests("session", trainingSource.personaId, draft.id);
  return {
    preview,
    read,
    draft,
    approvedReport,
    savePreview,
    reports,
    listSources,
    findPersona,
    setCases: (value: TrainingCase[]) => {
      cases = value;
    },
  };
}

it("publication preview refuses absent, optional and stale evidence without creating a preview", async () => {
  const { preview, approvedReport, savePreview, draft, setCases } = setup();
  await expect(preview()).rejects.toMatchObject({ code: "INCOMPLETE_INPUT" });
  const test = { id: "case", required: false, content: {} };
  setCases([test]);
  await expect(preview()).rejects.toMatchObject({ code: "INCOMPLETE_INPUT" });
  expect(approvedReport).not.toHaveBeenCalled();
  setCases([{ ...test, required: true }]);
  await expect(preview()).rejects.toThrow(/relatório aprovado e atual/);
  expect(approvedReport).toHaveBeenCalledWith(
    trainingSource.personaId,
    "skill",
    3,
    expect.stringMatching(/^[a-f0-9]{64}$/),
    expect.stringMatching(/^[a-f0-9]{64}$/),
  );
  expect(savePreview).not.toHaveBeenCalled();
  approvedReport.mockResolvedValue(true);
  const result = await preview();
  expect(result.warnings).toContainEqual(expect.stringMatching(/pub-other.*uses/));
  expect(savePreview).toHaveBeenCalledTimes(1);
  expect(draft.activePublicationId).toBeNull();
});

it("lists all saved cases for an invalid example without approving the draft or preview", async () => {
  const { read, preview, draft, approvedReport, savePreview, reports, setCases } = setup();
  const cases = Array.from({ length: 16 }, (_, i) => ({
    id: String(i),
    required: true,
    content: { name: "case-" + i },
  }));
  setCases(cases);
  const previous = await read();
  expect(previous.packageHash).toBeTruthy();
  approvedReport.mockClear();
  approvedReport.mockResolvedValue(true);
  reports.mockResolvedValue([
    {
      revision: draft.revision,
      packageHash: previous.packageHash,
      casesHash: previous.casesHash,
      approved: true,
    },
  ]);
  Object.assign(draft.training, {
    examples: [
      { id: "incomplete", purpose: "Example", explanation: "Incomplete", sql: "SELECT (" },
    ],
  });
  await expect(read()).resolves.toMatchObject({
    revision: draft.revision,
    cases,
    casesHash: previous.casesHash,
    packageHash: null,
    requiredApproved: false,
    reports: [{ current: false, approved: true }],
  });
  expect(approvedReport).not.toHaveBeenCalled();
  await expect(preview()).rejects.toMatchObject({ code: "INVALID_SQL" });
  expect(savePreview).not.toHaveBeenCalled();
});

it("checks ownership before reading cases or compiling the draft", async () => {
  const { findPersona, read, listSources, reports } = setup();
  findPersona.mockResolvedValue({ active: true, ownerId: "other", authorizationVersion: 1 });
  await expect(read()).rejects.toMatchObject({ code: "AUTHORIZATION_DENIED" });
  expect(listSources).not.toHaveBeenCalled();
  expect(reports).not.toHaveBeenCalled();
});

it("keeps unsafe aggregate drafts editable without relaxing publication", async () => {
  const { read, preview, draft, savePreview, setCases } = setup();
  setCases([{ id: "case", required: true, content: {} }]);
  Object.assign(draft.training, {
    sqlModel: "SELECT COUNT(*) AS total FROM orders o INNER JOIN groups g ON g.id = o.id",
    tables: [...draft.training.tables, { name: "groups", grain: ["id"], meaning: "Group" }],
    columns: [
      ...draft.training.columns,
      { table: "groups", name: "id", meaning: "Identifier", classification: "livre" },
    ],
    relationships: [
      {
        from: "orders",
        to: "groups",
        keys: [{ from: "id", to: "id" }],
        join: "inner",
        cardinality: "N:1",
        meaning: "Order group",
      },
    ],
  });
  await expect(read()).resolves.toMatchObject({
    cases: [{ id: "case" }],
    packageHash: null,
    requiredApproved: false,
  });
  await expect(preview()).rejects.toMatchObject({ code: "AGREGACAO_INSEGURA" });
  expect(savePreview).not.toHaveBeenCalled();
});

it.each([
  new Error("storage unavailable"),
  new DomainError({
    code: "INVALID_SQL",
    source: "sql_engine",
    stage: "validar_escopo",
    message: "engine",
    hint: "external",
  }),
])("propagates unexpected failures while computing report status", async (failure) => {
  const { read, listSources, reports } = setup();
  listSources.mockRejectedValue(failure);
  await expect(read()).rejects.toBe(failure);
  expect(reports).not.toHaveBeenCalled();
});
