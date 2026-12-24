import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/gestao-i02/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 45_000,
    hookTimeout: 45_000,
    outputFile: { json: "test-results/gestao-i02/vitest.json" },
    reporters: ["default", "json"],
  },
});
