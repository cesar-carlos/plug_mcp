import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

function check(code: string) {
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {planRetention,retire,checkedTree} from './scripts/retain-deployments.mjs';
const release=c=>({workspace:'/var/tmp/se7e-persona-test.'+c.repeat(8),imageId:'sha256:'+c.repeat(64),revision:c.repeat(40)});
const a=release('a'), b=release('b'), c=release('c');
${code}
`,
    ],
    { stdio: "pipe" },
  );
}

it("retém duas revisões distintas e preserva o rollback ao republicar", () => {
  check(`
assert.deepEqual(planRetention(c,[]),{keep:[c],stale:[]});
assert.deepEqual(planRetention(c,[b,a]),{keep:[c,b],stale:[a]});
const retry={...b,workspace:c.workspace};
assert.deepEqual(planRetention(retry,[b,a]),{keep:[retry,a],stale:[b]});
assert.throws(()=>planRetention(c,[{...a,workspace:'/var/tmp/other'}]));
assert.throws(()=>planRetention(c,[{...a,workspace:b.workspace},b]));
`);
});

it("limpa somente imagem MCP sem referências ou tags e protege diretórios em uso", () => {
  check(`
let refs='safe',tags=[],removed=[],files=0,sha=a.revision;
function run(args){
 if(args[0]==='ps'){ assert.equal(args[1],'-aq');return '1'.repeat(64); }
 if(args[0]==='inspect')return refs;
 if(args[1]==='ls')return a.imageId;
 if(args[1]==='inspect')return JSON.stringify([{Id:a.imageId,RepoTags:tags,Config:{Labels:{'io.se7e.runtime':'persona-v2-test-server'},Env:['GIT_SHA='+sha]}}]);
 removed.push(args);
}
const prune=(keep=[c,b])=>retire(a,keep,run,()=>()=>files++);
refs=a.workspace;
assert.throws(()=>prune());
refs='safe';sha=b.revision;
assert.throws(()=>prune());
assert.equal(files,0);
sha=a.revision;
refs=a.imageId;prune();
refs='safe';tags=['backup'];prune();
tags=[];prune([{...c,imageId:a.imageId},b]);
assert.deepEqual(removed,[]);
prune();
assert.equal(files,4);
assert.deepEqual(removed,[['image','rm','--no-prune',a.imageId]]);
`);
});

it("recusa arquivos extras ou alterados e remove apenas a árvore Git íntegra", () => {
  check(String.raw`
const path=mkdtempSync(join(tmpdir(),'mcp-retention-'));
const tree='100644 blob e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\tfile\0';
const file=join(path,'file'),extra=join(path,'private');
try{
 writeFileSync(file,'changed');
 assert.throws(()=>checkedTree(path,tree));
 writeFileSync(file,'');writeFileSync(extra,'');
 assert.throws(()=>checkedTree(path,tree));
 assert.ok(existsSync(file));
 rmSync(extra);
 checkedTree(path,tree)();
 assert.ok(!existsSync(path));
}finally{rmSync(path,{recursive:true,force:true});}
`);
});

it("só tenta retenção após observar o deploy com sucesso", () => {
  expect(readFileSync("scripts/deploy-persona-test.mjs", "utf8")).toMatch(
    /await verifyPersonaDeployment\([\s\S]*?retainDeployments\(revision, loaded.Id, run\)/,
  );
});
