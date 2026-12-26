import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
const { publishedRevision, findPublishedRevision, pendingDeployment } = (await import(
  pathToFileURL(resolve("scripts/pending-test-deployment.mjs")).href
)) as {
  publishedRevision: (run: unknown, jobs: unknown[], repository: string) => string | null;
  findPublishedRevision: (
    api: (path: string) => unknown,
    repository: string,
    currentRunId: number,
  ) => Promise<string | null>;
  pendingDeployment: (
    revision: string,
    baseline: string | null,
    git: (args: string[]) => string,
    classify: (paths: string) => boolean,
  ) => boolean;
};
const sha = "a".repeat(40),
  repo = "fixture/project";
const run = {
  id: 1,
  path: ".github/workflows/deploy.yml",
  repository: { full_name: repo },
  head_repository: { full_name: repo },
  head_branch: "main",
  head_sha: sha,
  event: "workflow_run",
  status: "completed",
  conclusion: "success",
};
const job = {
  name: `publish / ${sha}`,
  status: "completed",
  conclusion: "success",
  steps: [
    {
      name: "Publish the CI image",
      status: "completed",
      conclusion: "success",
      completed_at: "2026-10-28T12:00:00Z",
    },
  ],
};
it("ignora workflow verde sem envio e exige origem e publicação bem-sucedidas", () => {
  expect(publishedRevision(run, [job], repo)).toBe(sha);
  for (const conclusion of ["skipped", "failure", "cancelled"]) {
    expect(
      publishedRevision(run, [{ ...job, steps: [{ ...job.steps[0], conclusion }] }], repo),
    ).toBeNull();
  }
  expect(
    publishedRevision({ ...run, head_repository: { full_name: "other/project" } }, [job], repo),
  ).toBeNull();
  expect(publishedRevision(run, [job, job], repo)).toBeNull();
});
it("reconhece apenas o runner que enviou a imagem, incluindo o nome anterior da etapa", () => {
  const previous = "Publish the CI image, verify health and retain the previous release";
  const skipped = { ...job, steps: [{ ...job.steps[0], conclusion: "skipped" }] };
  const fallback = { ...job, name: `publish retry / ${sha}` };
  const last = { ...job, name: `publish last / ${sha}` };
  expect(
    publishedRevision(run, [{ ...job, steps: [{ ...job.steps[0], name: previous }] }], repo),
  ).toBe(sha);
  expect(publishedRevision(run, [skipped, fallback], repo)).toBe(sha);
  expect(publishedRevision(run, [skipped, { ...fallback, steps: skipped.steps }, last], repo)).toBe(
    sha,
  );
  expect(publishedRevision(run, [job, fallback], repo)).toBeNull();
  expect(publishedRevision(run, [skipped, { ...fallback, steps: skipped.steps }], repo)).toBeNull();
  expect(
    publishedRevision(
      run,
      [{ ...job, steps: [...job.steps, { ...job.steps[0], name: previous }] }],
      repo,
    ),
  ).toBeNull();
});

it("atravessa páginas e no-ops sem promovê-los a baseline", async () => {
  const paths: string[] = [];
  const api = (path: string) => {
    paths.push(path);
    if (path.endsWith("&page=1"))
      return { workflow_runs: Array.from({ length: 100 }, (_, i) => ({ ...run, id: i + 2 })) };
    if (path.endsWith("&page=2")) return { workflow_runs: [run] };
    return { total_count: 1, jobs: path.includes("/runs/1/") ? [job] : [{ ...job, steps: [] }] };
  };
  expect(await findPublishedRevision(api, repo, 999)).toBe(sha);
  expect(paths.some((p) => p.endsWith("page=2"))).toBe(true);
});
it("limita a cinco leituras e aguarda a publicação mais recente mesmo fora de ordem", async () => {
  let active = 0;
  let peak = 0;
  const runs = Array.from({ length: 12 }, (_, i) => ({ ...run, id: i + 1 }));
  const latest = "c".repeat(40);
  const actual = await findPublishedRevision(
    async (path) => {
      if (path.includes("/workflows/")) return { workflow_runs: runs };
      const newest = path.includes("/runs/11/");
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, newest ? 10 : 1));
      active--;
      return {
        total_count: 1,
        jobs: newest
          ? [
              {
                ...job,
                name: `publish / ${latest}`,
                steps: [{ ...job.steps[0], completed_at: "2026-10-30T12:00:00Z" }],
              },
            ]
          : [job],
      };
    },
    repo,
    999,
  );
  expect(actual).toBe(latest);
  expect(peak).toBe(5);
  expect(active).toBe(0);
});
it("poupa leituras antigas sem perder reexecuções, empates ou datas incertas em outras páginas", async () => {
  const lookups: number[] = [];
  const first = {
    ...run,
    run_attempt: 1,
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:02:00Z",
  };
  const newer = "d".repeat(40);
  const result = await findPublishedRevision(
    (path) => {
      if (path.endsWith("&page=1"))
        return {
          workflow_runs: Array.from({ length: 100 }, (_, i) => ({
            ...first,
            id: i + 1,
            ...(i === 0 ? { updated_at: "2026-10-28T12:01:00Z" } : {}),
          })),
        };
      if (path.endsWith("&page=2"))
        return {
          workflow_runs: [
            { ...first, id: 101, run_attempt: 2 },
            { ...first, id: 102, updated_at: "2026-10-28T12:00:00Z" },
            { ...first, id: 103, updated_at: "invalid" },
            { ...first, id: 104, updated_at: "2026-10-29T15:01:00Z" },
            { ...first, id: 105, updated_at: "2026-09-29T12:00:00Z" },
          ],
        };
      const id = Number(path.split("/runs/")[1]!.split("/")[0]);
      lookups.push(id);
      if (id === 101)
        return {
          total_count: 1,
          jobs: [
            {
              ...job,
              name: `publish retry / ${newer}`,
              steps: [{ ...job.steps[0], completed_at: "2026-10-29T12:00:00Z" }],
            },
          ],
        };
      return id === 1
        ? { total_count: 1, jobs: [job] }
        : { total_count: 1, jobs: [{ ...job, steps: [] }] };
    },
    repo,
    999,
  );
  expect(result).toBe(newer);
  expect(lookups).toEqual([1, 2, 3, 4, 5, 101, 102, 103, 104, 105]);
});
it("falha de API ou resposta incompleta não equivale a ausência de alterações", async () => {
  await expect(
    findPublishedRevision(
      () => {
        throw new Error("API unavailable");
      },
      repo,
      999,
    ),
  ).rejects.toThrow("API unavailable");
  await expect(
    findPublishedRevision(
      (p: string) =>
        p.includes("/workflows/") ? { workflow_runs: [run] } : { total_count: 2, jobs: [job] },
      repo,
      999,
    ),
  ).rejects.toThrow("Incomplete");
  expect(await findPublishedRevision(() => ({ workflow_runs: [] }), repo, 999)).toBeNull();
});
it("Git real: inclui correção antes do commit de teste; só ignora docs após publicação", () => {
  const dir = mkdtempSync(join(tmpdir(), "pending-deploy-"));
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
  try {
    git(["init"]);
    git(["config", "user.email", "fixture@example.test"]);
    git(["config", "user.name", "Fixture"]);
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/main.ts"), "old");
    git(["add", "."]);
    git(["commit", "-m", "published"]);
    const base = git(["rev-parse", "HEAD"]).trim();
    writeFileSync(join(dir, "src/main.ts"), "fixed");
    git(["commit", "-am", "runtime fix"]);
    const fixed = git(["rev-parse", "HEAD"]).trim();
    writeFileSync(join(dir, "README.md"), "docs");
    git(["add", "."]);
    git(["commit", "-m", "test followup"]);
    const head = git(["rev-parse", "HEAD"]).trim();
    const classify = (paths: string) => paths.split("\n").some((p) => p.startsWith("src/"));
    expect(pendingDeployment(head, base, git, classify)).toBe(true);
    expect(pendingDeployment(head, fixed, git, classify)).toBe(false);
    expect(pendingDeployment(head, head, git, classify)).toBe(false);
    expect(pendingDeployment(head, null, git, classify)).toBe(true);
    expect(() => pendingDeployment(base, head, git, classify)).toThrow();
    expect(() => pendingDeployment(head, "b".repeat(40), git, classify)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("reexecução antiga usa o horário da publicação, não a criação do workflow", async () => {
  const older = { ...run, id: 2, head_sha: "b".repeat(40) };
  expect(
    await findPublishedRevision(
      (p: string) =>
        p.includes("/workflows/")
          ? { workflow_runs: [run, older] }
          : {
              total_count: 1,
              jobs: [
                {
                  ...job,
                  name: `publish / ${p.includes("/runs/2/") ? older.head_sha : sha}`,
                  steps: [
                    {
                      ...job.steps[0],
                      completed_at: p.includes("/runs/2/")
                        ? "2026-10-29T12:00:00Z"
                        : "2026-10-28T12:00:00Z",
                    },
                  ],
                },
              ],
            },
      repo,
      999,
    ),
  ).toBe(older.head_sha);
});

it("workflow_run com main adiantada preserva o SHA do CI efetivamente publicado", () => {
  const workflow = readFileSync(resolve(".github/workflows/deploy.yml"), "utf8");
  expect(workflow).toContain("name: publish / ${{ github.event.workflow_run.head_sha }}");
  expect(workflow).toContain("ref: ${{ github.event.workflow_run.head_sha }}");
  expect(workflow).toContain("SHA: ${{ github.event.workflow_run.head_sha }}");
  expect(publishedRevision({ ...run, head_sha: "b".repeat(40) }, [job], repo)).toBe(sha);
  expect(publishedRevision(run, [{ ...job, name: "publish" }], repo)).toBeNull();
  expect(publishedRevision(run, [{ ...job, name: "publish / invalid" }], repo)).toBeNull();
});

it("publicação posterior sem SHA explícito não reutiliza comprovante antigo", async () => {
  expect(
    await findPublishedRevision(
      (path) =>
        path.includes("/workflows/")
          ? { workflow_runs: [run, { ...run, id: 2 }] }
          : {
              total_count: 1,
              jobs: [
                {
                  ...job,
                  ...(path.includes("/runs/2/")
                    ? {
                        name: "publish",
                        steps: [{ ...job.steps[0], completed_at: "2026-10-29T12:00:00Z" }],
                      }
                    : {}),
                },
              ],
            },
      repo,
      999,
    ),
  ).toBeNull();
});
