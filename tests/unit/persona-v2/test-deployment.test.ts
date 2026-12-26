import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../../src/config/env.js";
import { assertPersonaDeployment } from "../../../src/config/persona-deployment.js";

it("exige ativação independente e HTTPS para OAuth de gestão e bloqueia preparação sem leituras", () => {
  const clients = { "https://chat.fixture.test/client": ["https://chat.fixture.test/cb"] };
  const config = testConfig({ PERSONA_V2_MANAGEMENT_WEB: true, PERSONA_V2_OAUTH_CLIENTS: clients });
  expect(() => testConfig({ PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS: clients })).toThrow(/HTTPS/);
  expect(config.PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS).toEqual({});
  expect(config.PERSONA_V2_MANAGEMENT_PREPARE).toBe(false);
  expect(() => assertPersonaDeployment({ ...config, PERSONA_V2_MANAGEMENT_PREPARE: true })).toThrow(
    /leituras/,
  );
  expect(() =>
    assertPersonaDeployment({ ...config, PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS: clients }),
  ).toThrow(/leituras/);
  expect(() =>
    testConfig({
      PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS: {
        "https://chat.fixture.test/client": ["http://insecure.test/cb"],
      },
    }),
  ).toThrow();
});
const revision = "a".repeat(40);
const imageId = `sha256:${"b".repeat(64)}`;
const configuration = {
  NODE_ENV: "production" as const,
  PERSONA_V2_DEPLOYMENT: "test-server" as const,
  DATABASE_URL: "postgres://fixture:fixture@database/persona_v2_test",
  PUBLIC_BASE_URL: "https://persona.example.test",
  PLUG_SERVER_BASE_URL: "https://hub.example.test",
  MCP_ENCRYPTION_KEY: "f123456789abcde0".repeat(4),
};
it("binds the client destination to the accepted image revision", () => {
  const client = testConfig({
    ...configuration,
    PERSONA_V2_DEPLOYMENT: "clients",
    GIT_SHA: revision,
    PERSONA_V2_ACCEPTED_REVISION: revision,
  });
  expect(() => assertPersonaDeployment(client)).not.toThrow();
  expect(client.PERSONA_V2_MANAGEMENT_WEB).toBe(false);
  expect(() =>
    assertPersonaDeployment({ ...client, PERSONA_V2_MANAGEMENT_OWNER_READS: true }),
  ).toThrow(/gestão web/);
  expect(() => assertPersonaDeployment({ ...client, PERSONA_V2_MANAGEMENT_WEB: true })).toThrow(
    /Gestão web/,
  );
  expect(() =>
    assertPersonaDeployment(testConfig({ ...configuration, PERSONA_V2_MANAGEMENT_WEB: true })),
  ).not.toThrow();
  for (const overrides of [
    { GIT_SHA: undefined },
    { PERSONA_V2_ACCEPTED_REVISION: "b".repeat(40) },
    { NODE_ENV: "test" as const },
    { PUBLIC_BASE_URL: "http://example.test" },
  ]) {
    expect(() => assertPersonaDeployment({ ...client, ...overrides })).toThrow();
  }
});
const contract: unknown = JSON.parse(readFileSync("contracts/persona-v2-test-deploy.json", "utf8"));
function originFixture() {
  return {
    contract,
    revision,
    repository: "fixture/project",
    run: {
      id: 123,
      repository: { full_name: "fixture/project" },
      head_repository: { full_name: "fixture/project" },
      event: "push",
      head_branch: "main",
      head_sha: revision,
      path: ".github/workflows/ci.yml",
      status: "completed",
      conclusion: "success",
    },
    artifacts: [
      {
        id: 456,
        name: "persona-v2-test-server-amd64",
        expired: false,
        workflow_run: { id: 123, head_sha: revision },
        digest: `sha256:${"c".repeat(64)}`,
      },
    ],
    jobs: (contract as { requiredJobs: string[] }).requiredJobs.map((name) => ({
      name,
      status: "completed",
      conclusion: "success",
    })),
  };
}
function script(name: string, code: string, input: unknown): string {
  return execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import * as module from ${JSON.stringify(pathToFileURL(resolve(`scripts/${name}.mjs`)).href)}; import {readFileSync} from 'node:fs'; const f=JSON.parse(readFileSync(0,'utf8')); ${code}`,
    ],
    { input: JSON.stringify(input), encoding: "utf8", stdio: "pipe" },
  );
}
function verify(f: ReturnType<typeof originFixture>): string {
  return script(
    "check-persona-test-deploy",
    "module.validateTestDeployment(f.contract,f.revision,f.run,f.artifacts,f.jobs,f.repository); console.log('verified')",
    f,
  );
}

describe("test-server deployment authority", () => {
  it.each([
    "persistence",
    "browser",
    "browser-v2",
    "browser-oauth",
    "tests-linux",
    "tests-windows",
  ])("refuses absent or unsuccessful parallel gate %s", (name) => {
    for (const conclusion of ["failure", "skipped", "cancelled", "missing"]) {
      const f = originFixture();
      expect(f.jobs.some((j) => j.name === name)).toBe(true);
      if (conclusion === "missing") f.jobs = f.jobs.filter((j) => j.name !== name);
      else f.jobs.find((j) => j.name === name)!.conclusion = conclusion;
      expect(() => verify(f)).toThrow();
    }
  });
  it.each(["legacy", "persona-v2-candidate", "persona-v2-test-server"])(
    "accepts only a test-server proof, not %s by implication",
    (runtime) => {
      const proof = {
        schemaVersion: 1,
        revision,
        imageId,
        runtime,
        platform: "linux/amd64",
        archiveSha256: "d".repeat(64),
        archiveBytes: 100,
      };
      const check = (): string =>
        script("check-persona-test-deploy", "module.validateTestImage(f.proof,f.revision)", {
          proof,
          revision,
        });
      if (runtime === "persona-v2-test-server") expect(check).not.toThrow();
      else expect(check).toThrow();
    },
  );
  it("allows production protections only with explicit test-server and dedicated configuration", () => {
    expect(() => assertPersonaDeployment(testConfig(configuration))).not.toThrow();
    expect(() => assertPersonaDeployment(testConfig({ NODE_ENV: "production" }))).toThrow();
    expect(() => assertPersonaDeployment(testConfig())).not.toThrow();
  });
  it.each([
    { NODE_ENV: "development" as const },
    { DATABASE_URL: "postgres://fixture:fixture@database/se7e_mcp" },
    { DATABASE_URL: `${configuration.DATABASE_URL}?host=other` },
    { DATABASE_URL: `${configuration.DATABASE_URL}?%75ser=other` },
    { PUBLIC_BASE_URL: "http://persona.example.test" },
    { PLUG_SERVER_BASE_URL: "https://hub.example.test/path" },
    { MCP_ENCRYPTION_KEY: "0123456789abcdef".repeat(4) },
    { MCP_ENCRYPTION_LEGACY_KEY: "f".repeat(64) },
  ])("rejects unsafe runtime configuration %j", (overrides) => {
    expect(() => assertPersonaDeployment(testConfig({ ...configuration, ...overrides }))).toThrow();
  });
  it("accepts only exact successful CI origin and every required job", () => {
    expect(verify(originFixture())).toContain("verified");
  });
  it.each(["failure", "skipped", "cancelled"])(
    "rejects %s required checks even with successful run",
    (conclusion) => {
      const f = originFixture();
      f.jobs[0]!.conclusion = conclusion;
      expect(() => verify(f)).toThrow();
    },
  );
  it.each(["missing", "duplicate", "foreign", "expired", "revision", "artifact"])(
    "rejects %s provenance",
    (kind) => {
      const f = originFixture();
      if (kind === "missing") f.jobs.pop();
      if (kind === "duplicate") f.jobs.push(f.jobs[0]!);
      if (kind === "foreign") f.run.head_repository.full_name = "other/project";
      if (kind === "expired") f.artifacts[0]!.expired = true;
      if (kind === "revision") f.run.head_sha = "d".repeat(40);
      if (kind === "artifact") f.artifacts[0]!.name = "persona-v2-tested-image-amd64";
      expect(() => verify(f)).toThrow();
    },
  );
});

function deploy(
  failAt = -1,
  state = "exited",
  exitCode = 0,
  runtime = "persona-v2-test-server",
  pdfSetting: unknown = "false",
  online = false,
  fault = "",
): { calls: string[][]; failed: boolean } {
  return JSON.parse(
    script(
      "deploy-persona-test",
      `
    const calls=[]; let failed=false, stopped=false;
    console.log=()=>{};
    const expansion=f.fault.startsWith('schema');
    const run=(args,env)=>{
      calls.push(args); if(calls.length-1===f.failAt) throw Error('fixture');
      if(args[2]?.endsWith("-bridge")&&(!args.includes("docker-compose.persona-v2.bridge.yml") ||
        env?.PERSONA_V2_TEST_LOCAL_PORT!=="3336"))throw Error('wrong network or port');
      if(args.includes("stop")) stopped=true;
      if(args[0]==='image') return JSON.stringify([{Id:f.imageId,Os:'linux',Architecture:'amd64',Config:{Entrypoint:['./docker-entrypoint-persona-v2.sh'],Labels:{'io.se7e.runtime':f.runtime},Env:['GIT_SHA='+f.revision]}}]);
      if(args.includes('--format')) return JSON.stringify({services:{server:{ports:[{published:'3335'}],environment:{PERSONA_V2_PDF_ENABLED:f.pdfSetting,DATABASE_URL:'test-db'}}}});
      if(args.includes('ps')) return (stopped||f.online)?'c'.repeat(64):'';
      if(args[0]==='exec') return f.fault==='schema-none'?'none':f.fault==='schema-invalid'?'bad':'d'.repeat(64);
      if(args.at(-1)==='expand') return f.fault==='schema-failed'?'unknown':'ddl';
      if(args[0]==='inspect'&&!stopped) return JSON.stringify([{
        Id:'c'.repeat(64),Name:'/se7e-persona-v2-test-server-1',
        Config:{Labels:{'io.se7e.online-schema':expansion?'1':'0'},Env:['PERSONA_V2_DEPLOYMENT=test-server','DATABASE_URL='+(f.fault==='schema-db'?'wrong':'test-db')]},
        State:{Status:'running', Health:{Status:f.fault==='health'?'starting':'healthy'}},
        Image:f.fault==='identity'?'other':f.imageId,
        NetworkSettings:{Ports:{'3333/tcp':[{HostIp:'127.0.0.1',HostPort:f.fault==='port'?'3335':'3336'}]}}
      }]);
      if(args[0]==='inspect') return JSON.stringify([{State:{Status:f.state,ExitCode:f.exitCode,OOMKilled:false}}]);
      return '';
    };
    const traffic={
      assertInactiveBridge(){ if(f.fault==='active') throw Error(); },
      assertPrimary(){ if(f.fault==='proxy') throw Error(); },
      switchTraffic(route){calls.push(['route',route]); if(f.fault===route) throw Error();}
    };
    const observe=async()=>{ if(f.online) calls.push(['observe']); if(f.fault==='observe') throw Error(); };
    try {await module.runTestDeployment({...f,envFile:'/fixture/private.env',run,traffic,observe});}catch{failed=true;}
    process.stdout.write(JSON.stringify({calls,failed}));`,
      { revision, imageId, failAt, state, exitCode, runtime, pdfSetting, online, fault },
    ),
  ) as { calls: string[][]; failed: boolean };
}
describe("test deployment sequencing", () => {
  const live = (fault = "", pdf = "true", failAt = -1) =>
    deploy(failAt, "exited", 0, "persona-v2-test-server", pdf, true, fault);
  it("applies only the active image permit before the bridge and never reruns the offline migrator", () => {
    const result = live("schema");
    expect(result.failed).toBe(false);
    const calls = result.calls;
    const migration = calls.findIndex((c) => c.at(-1) === "expand");
    expect(migration).toBeGreaterThan(calls.findIndex((c) => c.at(-1) === "plan"));
    expect(calls[migration]).toContain("PERSONA_V2_EXPANSION=" + "d".repeat(64));
    expect(migration).toBeLessThan(calls.findIndex((c) => c.includes("up")));
    expect(calls.filter((c) => c.includes("migrate"))).toHaveLength(1);
    const failure = live("schema", "true", migration);
    expect(failure.failed).toBe(true);
    expect(failure.calls).toHaveLength(migration + 1);
    const ordinary = live("schema-none");
    expect(ordinary.failed).toBe(false);
    expect(ordinary.calls.flat()).not.toContain("migrate");
  });
  it.each(["schema-invalid", "schema-db", "schema-failed"])(
    "refuses %s without changing traffic or stopping services",
    (fault) => {
      const f = live(fault);
      expect(f.failed).toBe(true);
      expect(f.calls.flat()).not.toContain("stop");
      expect(f.calls.flat()).not.toContain("route");
      expect(f.calls.flat()).not.toContain("up");
      if (fault !== "schema-failed") expect(f.calls.flat()).not.toContain("expand");
    },
  );
  it.each(["true", "false"])(
    "serves through both drains with one worker and no online DDL (PDF %s)",
    (pdf) => {
      const result = live("", pdf);
      expect(result.failed).toBe(false);
      const actions = result.calls
        .filter(
          (c) =>
            c.includes("up") ||
            c.includes("stop") ||
            c.includes("rm") ||
            c[0] === "route" ||
            c[0] === "observe",
        )
        .map((c) =>
          c[0] === "compose"
            ? [
                c[2]?.endsWith("-bridge") ? "bridge" : "primary",
                c.find((a) => ["up", "stop", "rm"].includes(a)),
                c.at(-1),
              ].join(" ")
            : c.join(" "),
        );
      expect(actions).toEqual([
        ...(pdf === "true" ? ["bridge up pdf-renderer"] : []),
        "bridge up server",
        "route bridge",
        "primary stop worker",
        ...(pdf === "true" ? ["primary up pdf-renderer"] : []),
        "primary up worker",
        "observe",
        "route primary",
        "bridge stop " + (pdf === "true" ? "pdf-renderer" : "server"),
        "bridge rm " + (pdf === "true" ? "pdf-renderer" : "server"),
      ]);
      expect(result.calls.flat()).not.toContain("migrate");
      expect(result.calls.filter((c) => c[2]?.endsWith("-bridge")).flat()).not.toContain("worker");
    },
  );
  it.each(["active", "proxy", "identity", "port", "health", "bridge"])(
    "keeps the original server on %s failure",
    (fault) => {
      const result = live(fault);
      expect(result.failed).toBe(true);
      expect(result.calls.flat()).not.toContain("stop");
      expect(result.calls.flat()).not.toContain("migrate");
    },
  );
  it("shares the private database network and keeps the PDF socket separate", () => {
    const overlay = readFileSync("docker-compose.persona-v2.bridge.yml", "utf8");
    expect(overlay).toMatch(/external: true\s+name: se7e-persona-v2-test_default/);
    expect(overlay).not.toContain("volumes:");
    const nginx = readFileSync("scripts/mcp-traffic.conf", "utf8");
    expect(nginx).toContain("proxy_next_upstream off;");
    expect(nginx).toContain("if (-f /etc/nginx/snippets/mcp-bridge.active)");
    expect(nginx).toContain("proxy_pass http://127.0.0.1:$mcp_port;");
  });
  it("leaves the primary serving if compose cannot start the temporary server", () => {
    const index = live().calls.findIndex((c) => c.includes("up") && c.at(-1) === "server");
    expect(index).toBeGreaterThan(0);
    const result = live("", "true", index);
    expect(result.failed).toBe(true);
    expect(result.calls.flat()).not.toContain("route");
    expect(result.calls.flat()).not.toContain("stop");
  });
  it.each(["observe", "primary"])("keeps the bridge alive on %s failure", (fault) => {
    const result = live(fault);
    expect(result.failed).toBe(true);
    expect(result.calls).toContainEqual(["route", "bridge"]);
    expect(result.calls.filter((c) => c.includes("stop"))).toHaveLength(1);
    expect(result.calls.flat()).not.toContain("rm");
    if (fault === "observe") expect(result.calls).not.toContainEqual(["route", "primary"]);
  });
  it("rejects false readiness and successful responses from the wrong route", () => {
    script(
      "persona-traffic",
      `
      const ready=JSON.stringify({ready:true,generation:'persona-v2'});
      module.expectReady(ready+'\\n200 primary','primary');
      module.expectReady(ready+'\\n200 ');
      for(const data of [ready+'\\n200 bridge', ready+'\\n502 primary', '{}\\n200 primary',ready+'\\n200']) {
        let rejected=false;
        try{module.expectReady(data,'primary');}catch{rejected=true;}
        if(!rejected)throw Error();
      }`,
      {},
    );
  });
  it("preserves PDF opt-in and waits for the isolated renderer before starting the server", () => {
    const f = deploy(-1, "exited", 0, "persona-v2-test-server", "true");
    expect(f.failed).toBe(false);
    const commands = f.calls.map((args) => args.join(" "));
    expect(commands.at(-2)).toMatch(/up .*--pull never .*--wait .*pdf-renderer$/);
    expect(commands.at(-1)).toMatch(/up .*server worker$/);
    expect(
      f.calls
        .slice(2)
        .every(
          (args) => args[0] !== "compose" || args.includes("docker-compose.persona-v2.pdf.yml"),
        ),
    ).toBe(true);
    const failed = deploy(f.calls.length - 2, "exited", 0, "persona-v2-test-server", "true");
    expect(failed.failed).toBe(true);
    expect(failed.calls.at(-1)?.at(-1)).toBe("pdf-renderer");
  });
  it.each([null, true, "yes", "", "TRUE"])(
    "rejects invalid PDF setting %j before mutation",
    (value) => {
      const f = deploy(-1, "exited", 0, "persona-v2-test-server", value);
      expect(f.failed).toBe(true);
      expect(f.calls).toHaveLength(2);
    },
  );
  it("does not enable PDF implicitly", () => {
    const f = deploy();
    expect(f.failed).toBe(false);
    expect(f.calls.flat()).not.toContain("docker-compose.persona-v2.pdf.yml");
    expect(f.calls.flat()).not.toContain("pdf-renderer");
  });
  it("checks image/configuration, stops, migrates once and starts both services without rollback", () => {
    const f = deploy();
    expect(f.failed).toBe(false);
    const commands = f.calls.map((args) => args.join(" "));
    expect(commands.findIndex((c) => c.endsWith(" check"))).toBeLessThan(
      commands.findIndex((c) => c.includes(" stop ")),
    );
    expect(commands.at(-2)).toMatch(/run .*--pull never migrate$/);
    expect(commands.at(-1)).toMatch(/up .*--no-build .*--wait .*server worker$/);
    expect(commands.join("\n")).not.toMatch(/\b(down|rollback|build|pull)\b(?=\s*$)/m);
  });
  it.each(["false", "true"])(
    "stops at every failure without retrying a mutation (PDF %s)",
    (pdfSetting) => {
      const total = deploy(-1, "exited", 0, "persona-v2-test-server", pdfSetting).calls.length;
      for (let i = 0; i < total; i++) {
        const f = deploy(i, "exited", 0, "persona-v2-test-server", pdfSetting);
        expect(f.failed).toBe(true);
        expect(f.calls).toHaveLength(i + 1);
      }
    },
  );
  it.each([
    ["running", 0],
    ["exited", 137],
    ["restarting", 1],
  ] as const)("refuses migration after %s/%s stop", (state, exitCode) => {
    const f = deploy(-1, state, exitCode);
    expect(f.failed).toBe(true);
    expect(f.calls.some((args) => args.at(-1) === "migrate")).toBe(false);
  });
  it("rejects candidate/legacy before stopping services", () => {
    const f = deploy(-1, "exited", 0, "persona-v2-candidate");
    expect(f.failed).toBe(true);
    expect(f.calls).toHaveLength(1);
  });
});
