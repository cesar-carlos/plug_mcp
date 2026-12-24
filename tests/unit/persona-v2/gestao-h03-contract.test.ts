import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  H03_CONTRACT_VERSION,
  toH03ConsentimentoV1,
} from "../../../src/application/persona-v2/gestao/h03-contract.js";
import { gestaoConcessaoExemploSchema } from "../../../src/application/persona-v2/gestao/schemas.js";
import { HUB_CONTRACT_REF } from "../../../src/application/use-cases/shared/treinamento-base.js";
import { gestaoRegistrationManifest } from "../../../src/composition/gestao-registration.js";
import { iniciarCadastroFonteSchema } from "../../../src/application/persona-v2/gestao/persona-tool-schemas.js";

const root = resolve(".");
const grantFiles = [
  "contracts/gestao/examples/grant-by-binding.json",
  "contracts/gestao/examples/grant-empty-selection.json",
  "contracts/gestao/examples/grant-owner-without-persona.json",
  "contracts/gestao/examples/grant-revoked-other-instance.json",
];

describe("T01 H03 contract consumption", () => {
  it("pins h03.management-grants.v1 and leaves HUB_CONTRACT_REF untouched", () => {
    expect(H03_CONTRACT_VERSION).toBe("h03.management-grants.v1");
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(gestaoRegistrationManifest().mountedByP00).toBe(false);
  });

  it("parses P00 grant examples including empty selectedGrantIds", () => {
    for (const file of grantFiles) {
      const body = JSON.parse(readFileSync(resolve(root, file), "utf8"));
      const parsed = gestaoConcessaoExemploSchema.parse(body);
      expect(parsed.id).toBe(body.id);
      const consent = toH03ConsentimentoV1(parsed.consentimento);
      expect(Array.isArray(consent.selectedGrantIds)).toBe(true);
    }
    const empty = gestaoConcessaoExemploSchema.parse(
      JSON.parse(readFileSync(resolve(root, grantFiles[1]!), "utf8")),
    );
    expect(empty.consentimento.selectedGrantIds).toEqual([]);
  });

  it("keeps iniciar_cadastro_fonte empty object valid", () => {
    expect(iniciarCadastroFonteSchema.parse({})).toEqual({});
  });
});
