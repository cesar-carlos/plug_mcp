import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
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

function validate({ workspace, imageId, revision }) {
  requireSafe(
    typeof workspace === "string" &&
      typeof imageId === "string" &&
      typeof revision === "string" &&
      /^\/var\/tmp\/se7e-persona-test\.[A-Za-z0-9]{8}$/.test(workspace) &&
      /^sha256:[a-f0-9]{64}$/.test(imageId) &&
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

// Only unlink a complete, unchanged Git tree. Never traverse symlinks or
// recursively delete a directory which might have acquired private files.
export function checkedTree(path, tree) {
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
  function visit(dir, prefix) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, item.name);
      const name = prefix + item.name;
      if (item.isDirectory()) {
        visit(file, name + "/");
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

export function retire(record, keep, run, checkTree) {
  validate(record);
  requireSafe(!keep.some((item) => item.workspace === record.workspace));
  const ids = run(["ps", "-aq", "--no-trunc"]).trim().split(/\s+/);
  requireSafe(ids.every((id) => /^[a-f0-9]{64}$/.test(id)));
  const refs = run([
    "inspect",
    "--format",
    "{{.Image}} {{json .Mounts}} {{json .Config.Labels}}",
    ...ids,
  ]);
  requireSafe(refs.trim().split("\n").length === ids.length && !refs.includes(record.workspace));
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
export function retainDeployments(revision, imageId, run) {
  const current = { revision, imageId, workspace: process.cwd() };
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
      retire(record, keep, run, ({ workspace, revision }) => {
        privateDirectory(workspace);
        const tree = execFileSync("git", ["-C", "/root/plug_mcp", "ls-tree", "-rz", revision], {
          encoding: "utf8",
          timeout: 15000,
          stdio: "pipe",
        });
        return checkedTree(workspace, tree);
      });
    } catch {
      pending.push(record);
    }
  }
  save([...keep, ...pending]);
  console.log(
    JSON.stringify({
      rollbackRevision: keep[1]?.revision,
      retired: stale.length - pending.length,
      pending: pending.length,
    }),
  );
  if (pending.length)
    console.warn("::warning::MCP retention deferred for protected or unverifiable resources.");
}
