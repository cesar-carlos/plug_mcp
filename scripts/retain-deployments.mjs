import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const state = "/var/lib/plug-mcp-deploy";
const history = join(state, "releases.json");
const rollback = "se7e-test-server:rollback";

function requireSafe(condition) {
  if (!condition) throw new Error("Unsafe deployment retention state.");
}

function validate({ workspace, imageId, revision, archiveSha256 }) {
  requireSafe(
    typeof workspace === "string" &&
      typeof imageId === "string" &&
      typeof revision === "string" &&
      /^\/var\/tmp\/se7e-persona-test\.[A-Za-z0-9]{8}$/.test(workspace) &&
      /^sha256:[a-f0-9]{64}$/.test(imageId) &&
      (archiveSha256 === undefined ||
        (typeof archiveSha256 === "string" && /^[a-f0-9]{64}$/.test(archiveSha256))) &&
      /^[a-f0-9]{40}$/.test(revision),
  );
}

export function planRetention(current, records) {
  const releases = [current, ...records];
  releases.forEach(validate);
  requireSafe(new Set(releases.map((item) => item.workspace)).size === releases.length);
  // A redeploy of the same revision must not evict the last distinct release.
  const previous = records.find((item) => item.revision !== current.revision);
  const keep = previous ? [current, previous] : [current];
  const stale = records.filter((item) => !keep.some((k) => k.workspace === item.workspace));
  return { keep, stale };
}

function privateDirectory(path) {
  const info = lstatSync(path);
  requireSafe(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077));
}

// A killed SSH receiver may leave a large archive. Never load it all into RAM.
function checkArchive(file, digest) {
  const stat = lstatSync(file);
  requireSafe(
    digest && stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= 16 * 1024 ** 3,
  );
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(1024 * 1024);
  const fd = openSync(file, "r");
  try {
    for (let count; (count = readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, count));
    requireSafe(hash.digest("hex") === digest);
  } finally {
    closeSync(fd);
  }
}

// Only unlink a complete, unchanged Git tree. Never traverse symlinks or
// recursively delete a directory which might have acquired private files.
export function checkedTree(path, tree, archiveSha256) {
  const expected = new Map(
    tree
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const [header, name] = entry.split("\t");
        const [mode, type, hash] = header.split(" ");
        requireSafe(type === "blob" && ["100644", "100755"].includes(mode));
        return [name, hash];
      }),
  );
  const files = [],
    directories = [];
  requireSafe(expected.size > 0);
  function visit(dir, prefix) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, item.name);
      const name = prefix + item.name;
      if (item.isDirectory()) {
        visit(file, name + "/");
      } else if (name === "image.tar" && !expected.has(name)) {
        requireSafe(item.isFile());
        checkArchive(file, archiveSha256);
        files.push(file);
      } else {
        requireSafe(item.isFile() && expected.has(name));
        const data = readFileSync(file);
        requireSafe(
          createHash("sha1")
            .update("blob " + data.length + "\0")
            .update(data)
            .digest("hex") === expected.get(name),
        );
        expected.delete(name);
        files.push(file);
      }
    }
    directories.push(dir);
  }
  visit(path, "");
  requireSafe(!expected.size && files.length > 0);
  return () => {
    files.forEach((file) => unlinkSync(file));
    directories.forEach((dir) => rmdirSync(dir));
  };
}

function inspectImage(run, record) {
  const [image] = JSON.parse(run(["image", "inspect", record.imageId]));
  requireSafe(
    image.Id === record.imageId &&
      image.Config.Labels?.["io.se7e.runtime"] === "persona-v2-test-server" &&
      image.Config.Env.includes("GIT_SHA=" + record.revision),
  );
  return image;
}

function containerReferences(run) {
  const ids = run(["ps", "-aq", "--no-trunc"]).trim().split(/\s+/);
  requireSafe(ids.every((id) => /^[a-f0-9]{64}$/.test(id)));
  const refs = run([
    "inspect",
    "--format",
    "{{.Image}} {{json .Mounts}} {{json .Config.Labels}}",
    ...ids,
  ]);
  requireSafe(refs.trim().split("\n").length === ids.length && refs.trim().length > 0);
  return refs;
}

function predatesRollback(revision, target, previous) {
  const git = (...args) =>
    execFileSync("git", ["-C", "/root/plug_mcp", ...args], {
      encoding: "utf8",
      timeout: 15000,
      stdio: "pipe",
    }).trim();
  const next = git("rev-parse", "--verify", target + "^{commit}");
  requireSafe(next.startsWith(target) && next !== revision);
  git("merge-base", "--is-ancestor", revision, next);
  git("merge-base", "--is-ancestor", next, previous);
  return true;
}

// Manual MCP image backups use <old SHA>-<replacement SHA>. No other tags
// are ours to remove, even if the image carries the same runtime label.
export function retireBackups(keep, run, older = predatesRollback) {
  const result = { removed: 0, deferred: 0 };
  if (!keep[1]) return result;
  const backups = run([
    "image",
    "ls",
    "--no-trunc",
    "--filter",
    "reference=plug-mcp-local-backup:*",
    "--format",
    "{{.Repository}}:{{.Tag}} {{.ID}}",
  ]);
  for (const line of backups.trim().split("\n")) {
    const match =
      /^(plug-mcp-local-backup:([a-f0-9]{7,40})-([a-f0-9]{7,40})) (sha256:[a-f0-9]{64})$/.exec(
        line,
      );
    if (!match) continue;
    const [, tag, prefix, target, imageId] = match;
    if (keep.some((item) => item.imageId === imageId || item.revision.startsWith(prefix))) continue;
    try {
      const [image] = JSON.parse(run(["image", "inspect", tag]));
      const revisions = image.Config.Env.filter((value) => value.startsWith("GIT_SHA="));
      const revision = revisions[0]?.slice(8);
      requireSafe(
        image.Id === imageId &&
          image.RepoTags?.length === 1 &&
          image.RepoTags[0] === tag &&
          image.Config.Labels?.["io.se7e.runtime"] === "persona-v2-test-server" &&
          revisions.length === 1 &&
          /^[a-f0-9]{40}$/.test(revision) &&
          revision.startsWith(prefix) &&
          older(revision, target, keep[1].revision),
      );
      requireSafe(!containerReferences(run).includes(imageId));
      // Address only the inspected object, even if a tag moves after inspection.
      run(["image", "rm", "--no-prune", imageId]);
      result.removed++;
    } catch {
      result.deferred++;
    }
  }
  return result;
}

export function retire(record, keep, run, checkTree) {
  validate(record);
  requireSafe(!keep.some((item) => item.workspace === record.workspace));
  const refs = containerReferences(run);
  requireSafe(!refs.includes(record.workspace));
  const removeTree = checkTree(record);
  if (!keep.some((item) => item.imageId === record.imageId) && !refs.includes(record.imageId)) {
    const all = run(["image", "ls", "-aq", "--no-trunc"]).split(/\s+/);
    if (all.includes(record.imageId)) {
      const image = inspectImage(run, record);
      if (!image.RepoTags?.length) run(["image", "rm", "--no-prune", record.imageId]);
    }
  }
  removeTree();
}

function save(records) {
  const temp = history + "." + process.pid;
  writeFileSync(temp, JSON.stringify(records) + "\n", { flag: "wx", mode: 0o600, flush: true });
  renameSync(temp, history);
}

// Called only after verifyPersonaDeployment succeeds, under the SSH receiver lock.
export function retainDeployments(revision, imageId, run, archiveSha256) {
  const current = { revision, imageId, workspace: process.cwd(), archiveSha256 };
  mkdirSync(state, { recursive: true, mode: 0o700 });
  privateDirectory(state);
  const records = existsSync(history) ? JSON.parse(readFileSync(history, "utf8")) : [];
  const { keep, stale } = planRetention(current, records);
  for (const record of keep) {
    privateDirectory(record.workspace);
    inspectImage(run, record);
  }
  if (keep[1]) run(["image", "tag", keep[1].imageId, rollback]);
  save([...keep, ...stale]);
  const pending = [];
  for (const record of stale) {
    try {
      retire(record, keep, run, ({ workspace, revision, archiveSha256 }) => {
        privateDirectory(workspace);
        const tree = execFileSync("git", ["-C", "/root/plug_mcp", "ls-tree", "-rz", revision], {
          encoding: "utf8",
          timeout: 15000,
          stdio: "pipe",
        });
        return checkedTree(workspace, tree, archiveSha256);
      });
    } catch {
      pending.push(record);
    }
  }
  save([...keep, ...pending]);
  const backups = retireBackups(keep, run);
  console.log(
    JSON.stringify({
      rollbackRevision: keep[1]?.revision,
      retired: stale.length - pending.length,
      pending: pending.length,
      backups,
    }),
  );
  if (pending.length || backups.deferred)
    console.warn("::warning::MCP retention deferred for protected or unverifiable resources.");
}
