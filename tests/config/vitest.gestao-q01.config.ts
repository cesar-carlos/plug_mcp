import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/gestao-q01/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
    outputFile: { json: "test-results/gestao-q01/vitest.json" },
    reporters: ["default", "json"],
  },
});
