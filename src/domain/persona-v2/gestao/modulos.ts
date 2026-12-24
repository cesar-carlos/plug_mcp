export interface GestaoModuloRegistro {
  readonly id: string;
  readonly repositorio: "hub" | "mcp" | "mcp-web" | "hub-e-mcp";
  readonly reserva: readonly string[];
  readonly consome: readonly string[];
  readonly pontoDeRegistro: string;
  readonly naoInvadir: readonly string[];
}

/** P00 coordinates composition. Later modules fill these slots; P00 does not implement them. */
export const GESTAO_MODULOS: readonly GestaoModuloRegistro[] = [
  {
    id: "H01",
    repositorio: "hub",
    reserva: ["prisma/schema.prisma", "prisma/migrations/"],
    consome: [
      "src/domain/persona-v2/gestao/sessao.ts",
      "src/domain/persona-v2/gestao/identidade.ts",
    ],
    pontoDeRegistro: "plug_server/prisma/schema.prisma — H01 owns schema and persistence ports",
    naoInvadir: ["src/presentation/http/middlewares/auth.middleware.ts"],
  },
  {
    id: "M01",
    repositorio: "mcp",
    reserva: ["migrations/persona-v2/", "src/infrastructure/persistence/persona-v2/"],
    consome: ["src/domain/persona-v2/gestao/fonte.ts", "src/domain/persona-v2/gestao/concessao.ts"],
    pontoDeRegistro: "src/composition/gestao-registration.ts#m01Persistence",
    naoInvadir: ["migrations/persona-v2/"],
  },
  {
    id: "M02",
    repositorio: "mcp",
    reserva: [
      "src/infrastructure/http/persona-v2-admin.ts",
      "src/infrastructure/persistence/persona-v2/admin-sessions.ts",
    ],
    consome: ["src/domain/persona-v2/gestao/sessao.ts", "src/domain/ports/gestao.port.ts"],
    pontoDeRegistro: "src/composition/gestao-registration.ts#m02SessionTransport",
    naoInvadir: ["src/infrastructure/http/persona-v2-admin.ts middleware de sessão Client atual"],
  },
  {
    id: "W01",
    repositorio: "mcp-web",
    reserva: ["web/src/persona-v2/PersonaConsole.vue"],
    consome: [
      "src/domain/persona-v2/gestao/sessao.ts",
      "src/domain/persona-v2/gestao/acesso.ts",
      "src/application/persona-v2/gestao/rotas.ts",
    ],
    pontoDeRegistro:
      "web/src/persona-v2/PersonaConsole.vue — ponto de montagem documentado, sem edição em P00",
    naoInvadir: ["web/src/persona-v2/PersonaConsole.vue além do ponto de montagem"],
  },
  {
    id: "W02",
    repositorio: "mcp-web",
    reserva: [
      "web/src/persona-v2/SourceRegistrationForm.vue",
      "web/src/persona-v2/use-console-sources.ts",
      "web/src/persona-v2/source-form.ts",
    ],
    consome: ["src/domain/persona-v2/gestao/fonte.ts", "src/domain/persona-v2/gestao/sessao.ts"],
    pontoDeRegistro: "web/src/persona-v2/SourceRegistrationForm.vue — W02 only",
    naoInvadir: ["web/src/persona-v2/SourceRegistrationForm.vue"],
  },
  {
    id: "Q01",
    repositorio: "hub-e-mcp",
    reserva: [
      "tests/helpers/persona-v2-browser-server.ts",
      "tests/fixtures/gestao/",
      "plug_server/tests/integration/client_agents.integration.test.ts",
    ],
    consome: [
      "src/domain/persona-v2/gestao/erros.ts",
      "contracts/gestao/inventory.json",
      "tests/fixtures/gestao/",
    ],
    pontoDeRegistro: "src/composition/gestao-registration.ts#q01Coverage",
    naoInvadir: ["bancos operacionais"],
  },
];
