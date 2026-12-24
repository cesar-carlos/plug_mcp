import { createHash } from "node:crypto";
import { canonicalJson } from "../../domain/persona-v2/catalog.js";
import { GESTAO_OWNER_INSTRUCTIONS } from "./gestao-owner-instructions.js";
import { GESTAO_OWNER_TOOL_NAMES, gestaoOwnerToolDescriptors } from "./gestao-owner-catalog.js";

export const GESTAO_OWNER_PACKAGE_FORMAT = "gestao-owner-package-v1" as const;

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

export interface GestaoOwnerPackage {
  readonly format: typeof GESTAO_OWNER_PACKAGE_FORMAT;
  readonly runtime: "gestao";
  readonly tools: readonly string[];
  readonly instructionsHash: string;
  readonly catalogHash: string;
  readonly sqlTools: false;
  readonly personaTools: false;
  readonly installedPackageVerified: false;
}

export const gestaoOwnerPackage = (): GestaoOwnerPackage => ({
  format: GESTAO_OWNER_PACKAGE_FORMAT,
  runtime: "gestao",
  tools: [...GESTAO_OWNER_TOOL_NAMES],
  instructionsHash: sha256(GESTAO_OWNER_INSTRUCTIONS),
  catalogHash: sha256(canonicalJson(gestaoOwnerToolDescriptors())),
  sqlTools: false,
  personaTools: false,
  installedPackageVerified: false,
});

export const assertGestaoOwnerPackage = (value: GestaoOwnerPackage): void => {
  if (value.sqlTools || value.personaTools) {
    throw new Error("Pacote de gestão não pode incluir SQL ou tools de persona.");
  }
  const forbidden = value.tools.filter(
    (name) =>
      name.includes("sql") ||
      name.includes("fonte") ||
      name.includes("consulta") ||
      name.startsWith("obter_skill") ||
      name === "consultar_dados",
  );
  if (forbidden.length > 0) {
    throw new Error("Pacote de gestão misturou tools de persona ou SQL.");
  }
};
