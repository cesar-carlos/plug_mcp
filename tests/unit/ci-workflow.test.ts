import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { expect, it } from "vitest";

interface Step {
  "working-directory"?: string;
  "continue-on-error"?: boolean;
  run?: string;
  uses?: string;
  if?: string;
  with?: Record<string, unknown>;
}
interface Job {
  env?: Record<string, string>;
  name?: string;
  "runs-on"?: string;
  strategy?: { matrix: { include?: unknown[]; arch?: string[] } };
  needs?: string[];
  if?: string;
  services?: unknown;
  steps: Step[];
}
const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8")) as {
  jobs: Record<string, Job>;
};
const contract = JSON.parse(readFileSync("contracts/persona-v2-test-deploy.json", "utf8")) as {
  requiredJobs: string[];
};
const runs = (id: string): string[] => workflow.jobs[id]!.steps.flatMap((s) => s.run ?? []);

it("keeps independent Linux suites mandatory for publication with isolated services", () => {
  for (const id of ["verify", "persistence", "browser"]) {
    expect(workflow.jobs[id]!.needs).toBeUndefined();
    expect(workflow.jobs[id]!.if).toBeUndefined();
    expect(workflow.jobs[id]!.services).toHaveProperty("postgres");
    expect(workflow.jobs[id]!.services).toHaveProperty("redis");
    expect(contract.requiredJobs).toContain(id);
    expect(workflow.jobs["publish-image"]!.needs).toContain(id);
  }
  expect(runs("verify")).toEqual(
    expect.arrayContaining([
      "npm run release:preflight",
      "npm run db:migrate:legacy",
      "npm run runtime:check",
    ]),
  );
  const rehearsal = runs("persistence").find((command) =>
    command.includes("npm run management:rehearse"),
  );
  expect(rehearsal).toContain("npm run management:prepare");
  expect(rehearsal).toContain('npm run build --prefix "$prepared"');
  expect(runs("persistence")).toEqual(
    expect.arrayContaining([
      "npm run training:check",
      "npm run contract:check",
      "npm run test:migrations",
      "npm run test:persona-v2:postgres",
      "npm run test:persona-v2:cache",
    ]),
  );
  expect(runs("verify").indexOf("npm run db:migrate:legacy")).toBeLessThan(
    runs("verify").indexOf("npm run release:preflight"),
  );
});

it.each(["verify", "windows"])("audits development dependencies in %s", (job) => {
  expect(runs(job)).toEqual(
    expect.arrayContaining([
      "npm audit --include=dev --audit-level=moderate",
      "npm audit --prefix web --include=dev --audit-level=moderate",
    ]),
  );
});

it("audits the isolated Hub install before checking the unchanged contract", () => {
  const steps = workflow.jobs.persistence!.steps;
  const commands = runs("persistence");
  const preparation = commands.find((line) => line.includes("hub-test-dependencies.patch"));
  expect(preparation).toContain("git -c core.autocrlf=false -C plug_server_contract archive HEAD");
  expect(preparation).toContain('git -C "$RUNNER_TEMP/hub-contract" apply --no-index');
  const patch = readFileSync("contracts/hub-test-dependencies.patch", "utf8");
  expect(patch.match(/^(?:---|\+\+\+) .+$/gm)).toEqual([
    "--- a/package.json",
    "+++ b/package.json",
    "--- a/package-lock.json",
    "+++ b/package-lock.json",
  ]);
  const minimatch = /^\+\s+"minimatch": "(11\.(\d+)\.(\d+))",$/m.exec(patch);
  expect(Number(minimatch?.[2]) > 0 || Number(minimatch?.[3]) >= 25, "GHSA-p9q2-3w37-w9wr").toBe(
    true,
  );
  expect(patch).toContain(`/minimatch/-/minimatch-${minimatch?.[1]}.tgz`);
  const isolated = steps.filter(
    (s) => s["working-directory"] === "${{ runner.temp }}/hub-contract",
  );
  expect(isolated.map((s) => s.run)).toEqual([
    "npm ci",
    "npm audit --include=dev --audit-level=moderate",
    "npm run contract:check",
  ]);
  expect(steps.some((s) => s["working-directory"] === "plug_server_contract")).toBe(false);
  expect(commands.indexOf(preparation!)).toBeGreaterThan(
    commands.indexOf("npm run training:check"),
  );
  expect(steps.indexOf(isolated[0]!)).toBeGreaterThan(
    steps.findIndex((s) => s.run === preparation),
  );
});

it.each([
  ["verify", "tests-linux"],
  ["windows", "tests-windows"],
] as const)("preserves the full release gate across %s and %s", (build, tests) => {
  const original = workflow.jobs[build]!;
  const parallel = workflow.jobs[tests]!;
  expect(parallel.needs).toBeUndefined();
  expect(parallel.if).toBeUndefined();
  expect(parallel["runs-on"]).toBe(original["runs-on"]);
  expect(parallel.services).toEqual(original.services);
  expect(parallel.env).toEqual(original.env);
  expect(parallel.steps.slice(0, 5)).toEqual(original.steps.slice(0, 5));
  expect(workflow.jobs["publish-image"]!.needs).toContain(tests);
  expect(contract.requiredJobs).toContain(tests);
  const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;
  expect(scripts["release:check"]).toBe(
    "npm run release:preflight && npm test && npm run release:build",
  );
  expect(scripts["release:preflight"]).toBe(
    "npm run node:check && npm run compiler:check && npm run docs:check && npm run training:check && npm run management:check && npm run lint && npm run format:check && npm run typecheck",
  );
  expect(scripts["release:build"]).toBe("npm run build && npm run web:check");
  expect(runs(tests)).toEqual([
    "npm ci",
    "npm ci --prefix web --include=dev",
    "npm run compiler:check",
    ...(tests === "tests-linux" ? ["npm run db:migrate:legacy"] : []),
    "npm test",
  ]);
  expect(runs(build)).not.toContain("npm test");
  const commands = runs(build);
  const compile = commands.indexOf("npm run release:build");
  expect(compile).toBeGreaterThan(commands.indexOf("npm run release:preflight"));
  expect(
    commands.indexOf(
      build === "windows"
        ? "npx playwright test --config tests/config/playwright.console.config.ts"
        : "npm run runtime:check",
    ),
  ).toBeGreaterThan(compile);
  for (const job of [original, parallel])
    for (const step of job.steps) {
      expect(step.if).toBeUndefined();
      expect(step["continue-on-error"]).not.toBe(true);
    }
});
it("requires three isolated shards and schedules each auxiliary browser suite exactly once", () => {
  const browser = workflow.jobs.browser!;
  expect(browser.name).toBe("${{ matrix.suite }}");
  expect(browser.strategy?.matrix.include).toEqual([
    { suite: "browser", shard: "1/3" },
    { suite: "browser-v2", shard: "2/3" },
    { suite: "browser-oauth", shard: "3/3" },
  ]);
  expect(contract.requiredJobs).toContain("browser-v2");
  expect(contract.requiredJobs).toContain("browser-oauth");
  for (const [command, suite] of [
    ["tests/config/playwright.console.config.ts", "browser"],
    ["tests/config/playwright.persona-ui.config.ts", "browser-v2"],
    ["test:chatgpt:browser", "browser-oauth"],
    ["tests/config/playwright.persona-v2.config.ts", undefined],
  ] as const) {
    const matches = browser.steps.filter((step) => step.run?.includes(command));
    expect(matches).toHaveLength(1);
    expect(matches[0]!.if).toBe(suite ? `matrix.suite == '${suite}'` : undefined);
  }
});

it("uses native runners for both runtime architectures and only cancels superseded PRs", () => {
  const native = workflow.jobs["native-musl"]!;
  expect(native.strategy?.matrix.arch).toEqual(["amd64", "arm64"]);
  expect(native["runs-on"]).toBe(
    "${{ matrix.arch == 'arm64' && 'ubuntu-24.04-arm' || 'ubuntu-latest' }}",
  );
  expect(runs("native-musl")).toContain(
    'test "$(dpkg --print-architecture)" = "${{ matrix.arch }}"',
  );
  expect(workflow).toMatchObject({
    concurrency: {
      group: "ci-${{ github.event.pull_request.number || github.run_id }}",
      "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
    },
  });
});

it("runs browser suites against one build per job without parallelizing the shared fixture", () => {
  const commands = runs("browser");
  const build = commands.indexOf("npm run build --prefix web");
  expect(build).toBeGreaterThan(-1);
  expect(commands.filter((s) => s.includes("npm run build"))).toHaveLength(1);
  for (const command of [
    "npx playwright test --config tests/config/playwright.console.config.ts",
    "npx playwright test --config tests/config/playwright.persona-ui.config.ts",
    "npx playwright test --config tests/config/playwright.persona-v2.config.ts --fully-parallel --workers=1 --shard=${{ matrix.shard }}",
    "npm run test:chatgpt:browser",
  ])
    expect(commands.indexOf(command)).toBeGreaterThan(build);
  expect(commands).toContain("npx tsx scripts/prepare-ci-browser-dns.ts");
  expect(commands).toContain("npx playwright install --with-deps --only-shell chromium");
  expect(runs("windows")).toContain("npm run release:preflight");
  expect(runs("windows")).toContain(
    "npx playwright test --config tests/config/playwright.console.config.ts",
  );
  expect(readFileSync("tests/config/playwright.persona-v2.config.ts", "utf8")).toContain(
    "workers: 1",
  );
});

it("starts image builds independently but retains all final gates and exact image tests", () => {
  for (const id of ["native-musl", "persona-v2-candidate", "persona-v2-test-server"]) {
    const job = workflow.jobs[id]!;
    expect(job.needs).toBeUndefined();
    expect(workflow.jobs["publish-image"]!.needs).toContain(id);
    const build = job.steps.find((s) => s.uses?.startsWith("docker/build-push-action@"))!;
    expect(build.with).toMatchObject({
      context: ".",
      load: true,
      "build-args": "GIT_SHA=${{ github.sha }}",
    });
    expect(build.with!["cache-from"]).toContain(`scope=${id}-`);
    const stages = [...readFileSync("Dockerfile", "utf8").matchAll(/^FROM .+ AS (\S+)$/gm)].map(
      (match) => match[1],
    );
    expect(stages).toContain(build.with!.target);
    if (id === "persona-v2-test-server") expect(build.with!.target).toBe("runtime");
    expect(build.with!["cache-to"]).toContain("github.event_name == 'push'");
    expect(build.with!["cache-to"]).toContain("github.ref == 'refs/heads/main'");
    expect(
      job.steps.some((s) =>
        s.run?.includes(
          id === "native-musl" ? "smoke-runtime.mjs --migrate" : "test-persona-candidate.ps1",
        ),
      ),
    ).toBe(true);
  }
  for (const name of [
    "Documentation (ubuntu-latest)",
    "Documentation (windows-latest)",
    "windows",
    "native-musl (amd64)",
    "native-musl (arm64)",
    "persona-v2-candidate",
    "persona-v2-test-server",
  ])
    expect(contract.requiredJobs).toContain(name);
  expect(workflow.jobs["publish-image"]!.needs).toContain("documentation");
});
