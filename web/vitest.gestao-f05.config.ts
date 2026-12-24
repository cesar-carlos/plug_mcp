import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/persona-v2/gestao-dispositivos.test.ts"],
  },
});
