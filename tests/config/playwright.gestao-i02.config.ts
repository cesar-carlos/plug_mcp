import { defineConfig } from "@playwright/test";
import { GESTAO_I02_MCP_ORIGIN } from "../helpers/gestao-i02/resources.js";

export default defineConfig({
  testDir: "../gestao-i02-browser",
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: "line",
  outputDir: "../../test-results/gestao-i02/playwright",
  globalSetup: "../helpers/gestao-i02/playwright-setup.ts",
  use: {
    baseURL: GESTAO_I02_MCP_ORIGIN,
    browserName: "chromium",
    trace: "off",
    screenshot: "off",
    video: "off",
    permissions: ["clipboard-read", "clipboard-write"],
  },
});
