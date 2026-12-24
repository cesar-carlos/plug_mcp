import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "yaml";

it("verifica DNS antes de instalar Chromium sem remover gates ou tolerar falhas", () => {
  const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
  const steps = workflow.jobs.browser.steps as { run?: string; "continue-on-error"?: boolean }[];
  const dns = steps.findIndex((step) => step.run === "npx tsx scripts/prepare-ci-browser-dns.ts");
  const install = steps.findIndex(
    (step) => step.run === "npx playwright install --with-deps --only-shell chromium",
  );
  expect(dns).toBeGreaterThanOrEqual(0);
  expect(install).toBeGreaterThan(dns);
  for (const command of [
    "npx playwright test --config tests/config/playwright.console.config.ts",
    "npx playwright test --config tests/config/playwright.persona-ui.config.ts",
    "npx playwright test --config tests/config/playwright.persona-v2.config.ts --fully-parallel --workers=1 --shard=${{ matrix.shard }}",
    "npm run test:chatgpt:browser",
  ]) {
    const index = steps.findIndex((step) => step.run === command);
    expect(index).toBeGreaterThan(install);
    expect(steps[index]!["continue-on-error"]).not.toBe(true);
  }
  expect(steps[dns]!["continue-on-error"]).not.toBe(true);
  expect(steps[install]!["continue-on-error"]).not.toBe(true);
});

it.each([
  "npx playwright test --config tests/config/playwright.persona-v2.config.ts --fully-parallel --workers=1 --shard=${{ matrix.shard }}",
  "npm run test:chatgpt:browser",
])("fornece PostgreSQL explícito e isolado ao gate %s", (command) => {
  const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8")) as {
    jobs: {
      browser: {
        env: Record<string, string>;
        steps: { run?: string; env?: Record<string, string> }[];
      };
    };
  };
  const job = workflow.jobs.browser;
  const step = job.steps.find((entry) => entry.run === command);
  expect(step).toBeDefined();
  const environment = { ...job.env, ...step!.env };
  expect(environment.NODE_ENV).toBe("test");
  expect(environment.PERSONA_V2_TEST_DATABASE_URL).toBeDefined();
  const database = new URL(environment.PERSONA_V2_TEST_DATABASE_URL!);
  expect(database.protocol).toBe("postgres:");
  expect(database.hostname).toBe("localhost");
  expect(database.pathname).toMatch(/_test$/);
  expect(database.href).not.toBe(environment.DATABASE_URL);
});
