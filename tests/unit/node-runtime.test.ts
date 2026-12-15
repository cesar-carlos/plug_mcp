import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("mantém o Node do CI, do instalador Windows e das imagens alinhado ao mínimo do projeto", () => {
  const version = readFileSync(".nvmrc", "utf8").trim();
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const dockerfile = readFileSync("Dockerfile", "utf8");
  const installer = readFileSync("scripts/install-project-node.ps1", "utf8");
  const pattern = /\$version -notmatch '([^']+)'/.exec(installer)?.[1];

  expect(version).toMatch(/^26\.\d+\.\d+$/);
  expect(manifest.engines.node).toBe(`>=${version} <27`);
  expect(lock.packages[""].engines.node).toBe(manifest.engines.node);
  expect(/^ARG NODE_VERSION=(\S+)/m.exec(dockerfile)?.[1]).toBe(version);
  expect(pattern).toBeDefined();
  expect(version).toMatch(new RegExp(pattern!));
});
