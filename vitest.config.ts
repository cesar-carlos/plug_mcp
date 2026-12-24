import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // tests/live/ chama o plug-server real e roda só via `npm run test:live` (tests/config/vitest.live.config.ts).
    exclude: [
      // I02 boots the separate Hub checkout on a fixed port via npm run test:gestao-i02.
      "tests/gestao-i02/**",
      "tests/live/**",
      "tests/persona-v2/**",
      "tests/homologation/**",
      "**/node_modules/**",
    ],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
