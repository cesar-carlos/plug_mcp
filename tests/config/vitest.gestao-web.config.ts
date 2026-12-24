import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "tests/homologation/gestao-web-postgres.test.ts",
      "tests/homologation/gestao-global-postgres.test.ts",
    ],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    outputFile: { json: "test-results/gestao-web/vitest.json" },
    reporters: ["default", "json"],
  },
});
