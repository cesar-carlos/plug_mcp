import { it, expect } from "vitest";
import { parsePermissions } from "../../../src/domain/persona-v2/permissions-schema.js";
import { gestaoConsentSelectionSchema } from "../../../src/domain/persona-v2/gestao-persistence.js";

const previous = {
  sourceIds: [],
  skills: [],
  externalOperationIds: [],
  administrative: [] as const,
};

it("leitor estrito da versão anterior recusa campo novo no JSON de permissões e omissão não concede gestão", () => {
  expect(parsePermissions(previous)).toEqual(previous);
  expect(() => parsePermissions({ ...previous, managementGrants: [{ accountId: "x" }] })).toThrow();
  expect(() => parsePermissions({ ...previous, gestao: true })).toThrow();
  const omitted = gestaoConsentSelectionSchema.parse({
    accountLinkIds: [],
    actions: [],
    agentIds: [],
  });
  expect(omitted).toEqual({ entries: [] });
});
