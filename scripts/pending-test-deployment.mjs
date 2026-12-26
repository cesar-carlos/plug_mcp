import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const shaPattern = /^[a-f0-9]{40}$/;

// A successful workflow may only have reported "no runtime changes".
// Only the successful SSH publication step is evidence of a deployed image.
function publication(run, jobs, repository) {
  if (
    run.path !== ".github/workflows/deploy.yml" ||
    run.repository?.full_name !== repository ||
    run.head_repository?.full_name !== repository ||
    run.head_branch !== "main" ||
    run.event !== "workflow_run" ||
    run.status !== "completed" ||
    run.conclusion !== "success" ||
    !shaPattern.test(run.head_sha ?? "")
  )
    return null;
  const isUpload = (step) =>
    step.name === "Publish the CI image" ||
    step.name === "Publish the CI image, verify health and retain the previous release";
  const publishers = jobs.filter(
    (job) =>
      /^publish(?: retry| last)?(?: \/ |$)/.test(job.name) &&
      job.steps?.some((step) => isUpload(step) && step.conclusion !== "skipped"),
  );
  if (publishers.length !== 1) return null;
  const publisher = publishers[0];
  const steps = publisher.steps.filter(isUpload);
  return publisher.status === "completed" &&
    publisher.conclusion === "success" &&
    steps.length === 1 &&
    steps[0].status === "completed" &&
    steps[0].conclusion === "success"
    ? {
        // workflow_run.head_sha can be newer than the triggering CI revision.
        // Old jobs without an explicit revision cannot prove their deployed SHA.
        revision: /^publish(?: retry| last)? \/ ([a-f0-9]{40})$/.exec(publisher.name)?.[1] ?? null,
        completed: Date.parse(steps[0].completed_at),
      }
    : null;
}

export function publishedRevision(run, jobs, repository) {
  return publication(run, jobs, repository)?.revision ?? null;
}

// Only a completed first attempt can be ruled out by its last update. Always
// inspect reruns, uncertain metadata and times near the receipt (clock skew).
function predatesReceipt(run, latest) {
  if (!latest || run.run_attempt !== 1 || run.status !== "completed") return false;
  const utc = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
  if (!utc.test(run.created_at) || !utc.test(run.updated_at)) return false;
  const created = Date.parse(run.created_at);
  const updated = Date.parse(run.updated_at);
  return created <= updated && updated + 5 * 60_000 < latest.completed;
}

export async function findPublishedRevision(api, repository, currentRunId) {
  // A rerun of an older workflow can finish last: compare actual publication times.
  let latest = null;
  for (let page = 1; page <= 100; page++) {
    const result = await api(
      `repos/${repository}/actions/workflows/deploy.yml/runs?status=success&per_page=100&page=${page}`,
    );
    if (!Array.isArray(result.workflow_runs)) throw new Error("Invalid deployment history.");
    // Bound concurrent reads. Process receipts in page order, including old reruns.
    const runs = result.workflow_runs.filter((run) => String(run.id) !== String(currentRunId));
    const batchSize = 5;
    for (let offset = 0; offset < runs.length; offset += batchSize) {
      const batch = runs.slice(offset, offset + batchSize).filter((run) => {
        if (!Number.isSafeInteger(run.id) || run.id <= 0) throw new Error("Invalid run ID.");
        return !predatesReceipt(run, latest);
      });
      const responses = await Promise.all(
        batch.map((run) =>
          api(`repos/${repository}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`),
        ),
      );
      for (const [index, response] of responses.entries()) {
        if (!Array.isArray(response.jobs) || response.total_count !== response.jobs.length)
          throw new Error("Incomplete deployment jobs.");
        const receipt = publication(batch[index], response.jobs, repository);
        if (receipt) {
          const { revision, completed } = receipt;
          if (!Number.isFinite(completed)) throw new Error("Missing publication time.");
          if (latest && completed === latest.completed && revision !== latest.revision)
            throw new Error("Ambiguous publication history.");
          if (!latest || completed > latest.completed) latest = { revision, completed };
        }
      }
    }
    if (result.workflow_runs.length < 100) return latest?.revision ?? null;
  }
  throw new Error("Deployment history limit exceeded.");
}

export function pendingDeployment(revision, baseline, git, classify) {
  if (!shaPattern.test(revision) || (baseline !== null && !shaPattern.test(baseline)))
    throw new Error("Invalid revision.");
  git(["cat-file", "-e", `${revision}^{commit}`]);
  if (baseline === null) return true; // No receipt: verify and publish, never silently skip.
  git(["merge-base", "--is-ancestor", baseline, revision]); // Refuse rollback/divergence.
  if (baseline === revision) return false;
  const paths = git(["diff", "--no-renames", "--name-only", "-z", baseline, revision])
    .split("\0")
    .filter(Boolean);
  if (paths.some((path) => /[\r\n]/.test(path))) throw new Error("Unsupported filename.");
  return classify(paths.join("\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const repository = process.env.GITHUB_REPOSITORY;
    const revision = process.env.SHA;
    if (
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "") ||
      !/^\d+$/.test(process.env.GITHUB_RUN_ID ?? "") ||
      !process.env.GITHUB_OUTPUT
    )
      throw new Error("Deployment context missing.");
    const run = (command, args, options = {}) =>
      execFileSync(command, args, {
        encoding: "utf8",
        stdio: "pipe",
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024,
        ...options,
      });
    const gh = promisify(execFile);
    let historyReads = 0;
    const baseline = await findPublishedRevision(
      async (path) => {
        historyReads++;
        const { stdout } = await gh("gh", ["api", path], {
          encoding: "utf8",
          timeout: 60000,
          maxBuffer: 16 * 1024 * 1024,
        });
        return JSON.parse(stdout);
      },
      repository,
      process.env.GITHUB_RUN_ID,
    );
    const publish = pendingDeployment(
      revision,
      baseline,
      (args) => run("git", args),
      (input) => {
        try {
          run("bash", ["scripts/should-publish-production.sh"], { input });
          return true;
        } catch (error) {
          if (error.status === 1) return false;
          throw error;
        }
      },
    );
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `publish=${publish}\nbaseline=${baseline ?? "none"}\n`,
    );
    console.log(JSON.stringify({ revision, baseline, publish, historyReads }));
  } catch (error) {
    console.error(`Pending deployment check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
