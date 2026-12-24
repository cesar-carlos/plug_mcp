import { defineConfig } from "@playwright/test";
import { GESTAO_Q01_ORIGIN, GESTAO_Q01_OUTPUT_DIR } from "../helpers/gestao-q01/resources.js";

export default defineConfig({
  testDir: "../gestao-q01-browser",
  workers: 1,
  retries: 0,
  timeout: 60000,
  reporter: "line",
  outputDir: `../../${GESTAO_Q01_OUTPUT_DIR}/playwright`,
  globalSetup: "../helpers/gestao-q01/playwright-setup.ts",
  use: {
    baseURL: GESTAO_Q01_ORIGIN,
    browserName: "chromium",
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});
