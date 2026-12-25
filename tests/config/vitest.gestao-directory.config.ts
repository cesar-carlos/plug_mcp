import { defineConfig } from "vitest/config";

// Explicit only. This fixture starts the real Prisma Hub on a private loopback port.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/homologation/gestao-directory-postgres.test.ts"],
    fileParallelism: false,
    testTimeout: 240_000,
    hookTimeout: 30_000,
    outputFile: { json: "test-results/gestao-directory/vitest.json" },
    reporters: ["default", "json"],
  },
});
