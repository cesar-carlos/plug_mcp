import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/gestao-f03/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
    outputFile: { json: "test-results/gestao-f03/vitest.json" },
    reporters: ["default", "json"],
  },
});
