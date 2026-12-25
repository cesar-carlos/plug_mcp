import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertInventoryInvariants,
  parseApiMarkdown,
  parseExecutorMap,
} from "../../../src/application/persona-v2/gestao/parse-api-md.js";
import {
  buildInventory,
  checkPublicManagementSpec,
  checkManagementCheckout,
  loadInventorySources,
} from "../../../src/application/persona-v2/gestao/build-inventory.js";
import { GESTAO_EXAMPLE_FILES } from "../../../src/application/persona-v2/gestao/examples.js";
import { gestaoExampleSchemas } from "../../../src/application/persona-v2/gestao/schemas.js";
import {
  GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256,
  GESTAO_EXECUTION_PIN,
  GESTAO_HUB_PROJECTION_FILE,
  GESTAO_HUB_PROJECTION_SHA256,
  GESTAO_PUBLIC_OPENAPI_SHA256,
  HUB_MANAGEMENT_OBSERVED_HEAD,
  HUB_MANAGEMENT_REF,
} from "../../../src/application/persona-v2/gestao/refs.js";
import { HUB_CONTRACT_REF } from "../../../src/application/use-cases/shared/treinamento-base.js";
import { GESTAO_MODULOS } from "../../../src/domain/persona-v2/gestao/modulos.js";
import { gestaoRegistrationManifest } from "../../../src/composition/gestao-registration.js";
import {
  GESTAO_HUB_PROPOSTAS,
  GESTAO_HUB_REUSO_PRIMEIRA_ONDA,
} from "../../../src/application/persona-v2/gestao/rotas.js";

const root = resolve(".");
const markdown = readFileSync(resolve(root, "docs/features/gestao-plug-server/api.md"), "utf8");

describe("V01 inventário de gestão", () => {
  it("exige o contrato do checkout indicado mesmo quando existe uma projeção local", () => {
    const dir = mkdtempSync(resolve(tmpdir(), "management-evidence-"));
    const contracts = resolve(dir, "contracts");
    const file = resolve(contracts, "plug-mcp-management-v1.json");
    mkdirSync(contracts);
    try {
      expect(() => checkManagementCheckout(root, dir)).toThrow(/ENOENT/);
      expect(() => loadInventorySources(root, dir)).toThrow(/Missing explicit/);
      writeFileSync(file, JSON.stringify({ api: { specSha256: "sample" } }));
      expect(loadInventorySources(root, dir).checkoutOpenApiSha256).toBe("sample");
      const frozen = readFileSync(resolve(root, GESTAO_HUB_PROJECTION_FILE));
      writeFileSync(file, frozen);
      expect(() => checkManagementCheckout(root, dir)).not.toThrow();
      writeFileSync(file, Buffer.concat([frozen, Buffer.from(" ")]));
      expect(() => checkManagementCheckout(root, dir)).toThrow(/differs/);
    } finally {
      unlinkSync(file);
      rmdirSync(contracts);
      rmdirSync(dir);
    }
  });

  it("separa a especificação pública atual da análise histórica e verifica o arquivo indicado", () => {
    const sources = loadInventorySources(root);
    expect(GESTAO_PUBLIC_OPENAPI_SHA256).not.toBe(GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256);
    const inventory = buildInventory(sources);
    expect(inventory.analysis.publicOpenApiSha256).toBe(GESTAO_ANALYSIS_PUBLIC_OPENAPI_SHA256);
    expect(inventory.observed.publicOpenApiSha256).toBe(GESTAO_PUBLIC_OPENAPI_SHA256);
    expect(inventory.observed.hubHead).toBe(HUB_MANAGEMENT_OBSERVED_HEAD);
    expect(inventory.observed.hubHead).not.toBe(inventory.analysis.hub);
    expect(
      createHash("sha256")
        .update(readFileSync(resolve(root, GESTAO_HUB_PROJECTION_FILE)))
        .digest("hex"),
    ).toBe(GESTAO_HUB_PROJECTION_SHA256);
    expect(
      readFileSync(resolve(root, "docs/features/gestao-plug-server/progresso.md"), "utf8"),
    ).toContain(GESTAO_PUBLIC_OPENAPI_SHA256);
    const file = process.env.PLUG_SERVER_PUBLIC_OPENAPI_FILE;
    if (file !== undefined) {
      const bytes = readFileSync(file);
      expect(checkPublicManagementSpec(bytes, inventory.http)).toBe(GESTAO_PUBLIC_OPENAPI_SHA256);
      expect(() => checkPublicManagementSpec(bytes, inventory.http.slice(0, 77))).toThrow(
        /operations differ/,
      );
      expect(() =>
        checkPublicManagementSpec(Buffer.concat([bytes, Buffer.from(" ")]), inventory.http),
      ).toThrow(/SHA-256/);
    }
  });

  it("recusa substituir a especificação pública pela projeção do checkout", () => {
    expect(() =>
      checkPublicManagementSpec(
        readFileSync(resolve(root, GESTAO_HUB_PROJECTION_FILE)),
        parseApiMarkdown(markdown).http,
      ),
    ).toThrow(/SHA-256/);
  });

  it("deriva 84 operações HTTP em 76 caminhos e 23 RPC únicos com executor, tarefa e caso V", () => {
    const parsed = parseApiMarkdown(markdown);
    assertInventoryInvariants(parsed);
    expect(parsed.http).toHaveLength(84);
    expect(parsed.rpc).toHaveLength(23);
    expect(new Set(parsed.http.map((row) => row.id)).size).toBe(84);
    expect(new Set(parsed.http.map((row) => row.path)).size).toBe(76);
    expect(new Set(parsed.http.map((row) => `${row.method} ${row.path}`)).size).toBe(84);
    expect(new Set(parsed.rpc.map((row) => row.id)).size).toBe(23);
    for (const row of [...parsed.http, ...parsed.rpc]) {
      expect(row.executor.length).toBeGreaterThan(0);
      expect(row.tarefa).toMatch(/^[A-Z]\d{2}$/);
      expect(row.caso).toMatch(/^V\d{2}$/);
    }
  });

  it("mantém os IDs anteriores e reserva H078 a H084 para o Admin em F09", () => {
    const { http } = parseApiMarkdown(markdown);
    // Original H001–H077 map in 9758619, independent of wording and generated JSON.
    const original = http.slice(0, 77).map(({ id, method, path }) => ({ id, method, path }));
    expect(createHash("sha256").update(JSON.stringify(original)).digest("hex")).toBe(
      "8630f6341f8691a26e9dc4777a0c3ae9be9d8882330f955ebe47799efcc803b2",
    );
    const admin = http.slice(77);
    expect(admin.map((row) => `${row.id} ${row.method} ${row.path}`)).toEqual([
      "H078 GET /admin/activity/audit",
      "H079 GET /admin/activity/devices",
      "H080 GET /admin/directory",
      "H081 POST /admin/activity/devices/{installationId}/revoke",
      "H082 POST /admin/agents/{agentId}/reactivate",
      "H083 POST /admin/agents/{agentId}/transfer",
      "H084 POST /admin/registrations/{userId}/decision",
    ]);
    for (const row of admin) {
      expect(row).toMatchObject({
        tarefa: "F09",
        caso: "V11",
        restContract: false,
        canalIa: row.method === "GET" ? "Consultar" : "Confirmar",
      });
      expect(row.executor).toContain("Admin vigente");
    }
    const sources = loadInventorySources(root);
    const previous = buildInventory({
      ...sources,
      hubOperations: original,
    });
    expect(previous.divergences.filter((d) => d.code === "http_missing_from_openapi")).toHaveLength(
      7,
    );
  });

  it("recusa ID duplicado e método HTTP sem responsável", () => {
    const duplicate = markdown.replace("| H002 |", "| H001 |");
    expect(() => assertInventoryInvariants(parseApiMarkdown(duplicate))).toThrow(
      /Duplicate inventory ID H001/,
    );
    const stripped = markdown.replace(
      "| H001 a H009, H037 a H040, H067 a H071 |",
      "| H037 a H040, H067 a H071 |",
    );
    const parsed = parseApiMarkdown(stripped);
    expect(parsed.http.find((row) => row.id === "H001")?.executor).toBe("");
    expect(() => assertInventoryInvariants(parsed)).toThrow(/Operations without executor: H001/);
  });

  it("preserva o pin de execução e deixa a referência de gestão provisória", () => {
    expect(HUB_CONTRACT_REF).toBe("5229675a25cc617c493d533e8d43a87e73dee715");
    expect(GESTAO_EXECUTION_PIN).toBe(HUB_CONTRACT_REF);
    expect(HUB_MANAGEMENT_REF).toBeNull();
  });

  it("valida exemplos positivos e recusa extra field, retry e perfil cruzado", () => {
    for (const example of GESTAO_EXAMPLE_FILES) {
      const body = JSON.parse(readFileSync(resolve(root, example.file), "utf8"));
      expect(gestaoExampleSchemas[example.kind].parse(body).id).toBe(body.id);
    }
    expect(() =>
      gestaoExampleSchemas.sessao.parse({
        ...JSON.parse(
          readFileSync(resolve(root, "contracts/gestao/examples/session-client-own.json"), "utf8"),
        ),
        extra: true,
      }),
    ).toThrow();
    expect(() =>
      gestaoExampleSchemas.capacidade.parse({
        id: "bad-retry",
        description: "retry",
        perfil: "gestao",
        fields: ["supportId"],
        error: {
          code: "GESTAO_UNAVAILABLE",
          httpStatus: 503,
          supportId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6",
          retry: true,
        },
      }),
    ).toThrow();
  });

  it("congela pontos de registro da onda 1 sem montar rotas", () => {
    const manifest = gestaoRegistrationManifest();
    expect(manifest.mountedByP00).toBe(false);
    expect(GESTAO_MODULOS.map((row) => row.id)).toEqual(["H01", "M01", "M02", "W01", "W02", "Q01"]);
    expect(GESTAO_HUB_REUSO_PRIMEIRA_ONDA).toContain("POST /auth/login");
    expect(GESTAO_HUB_PROPOSTAS.some((row) => row.startsWith("POST /management/"))).toBe(true);
  });

  it("reproduz o inventário gerado e registra divergências sem silenciar o SHA público", () => {
    const inventory = buildInventory(
      loadInventorySources(root, process.env.PLUG_SERVER_MANAGEMENT_CHECKOUT),
    );
    const committed = JSON.parse(
      readFileSync(resolve(root, "contracts/gestao/inventory.json"), "utf8"),
    );
    expect(committed.http).toEqual(inventory.http);
    expect(committed.rpc).toEqual(inventory.rpc);
    expect(inventory.divergences.map((row) => row.code)).toContain("execution_pin_preserved");
    expect(inventory.divergences.map((row) => row.code)).toContain("management_ref_provisional");
    expect(
      inventory.divergences.some(
        (row) =>
          row.code === "public_openapi_sha_not_reproduced" ||
          row.code === "hub_openapi_not_compared",
      ),
    ).toBe(true);
    expect(readFileSync(resolve(root, GESTAO_HUB_PROJECTION_FILE), "utf8").length).toBeGreaterThan(
      100,
    );
    const executors = parseExecutorMap(markdown);
    expect(executors.get("H051")).toBeTruthy();
    expect(executors.get("R013")).toBeTruthy();
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(workflow).toContain("npm run management:check");
    expect(workflow).toContain("npm run training:check");
    expect(readFileSync("package.json", "utf8")).toContain(
      '"training:check": "tsx scripts/check-training-base.ts"',
    );
  });
});
