import { randomBytes } from "node:crypto";
import pg, { type PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { prepareBusinessFixture } from "../../scripts/evaluation/business-fixture.js";
import { personaV2TestDatabaseUrl } from "../../src/config/persona-v2-test.js";
import { personaBusinessCases } from "../evaluation/persona-v2-business-cases.js";

async function withSource(admin: pg.Pool, base: URL, run: (client: PoolClient) => Promise<void>) {
  const name = "se7e_persona_" + randomBytes(6).toString("hex") + "_test";
  const pool = new pg.Pool({ connectionString: new URL("/" + name, base).href });
  await admin.query('CREATE DATABASE "' + name + '"');
  try {
    const client = await pool.connect();
    try {
      await run(client);
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
    await admin.query('DROP DATABASE "' + name + '"');
  }
}

async function verifyFacts(south: PoolClient, north: PoolClient) {
  const cases = [...personaBusinessCases("adjustment"), ...personaBusinessCases("reserved")];
  const facts = cases
    .flatMap((c) =>
      [c, ...(c.followUps ?? [])].map((turn, index) => ({
        id: c.id + "/" + index,
        expected: turn.expected,
      })),
    )
    .filter((turn) => turn.expected.behavior?.requireExactResultRows);
  const remaining = new Map(facts.map(({ id, expected }) => [id, expected]));
  function check(id: string, source: "south" | "north", rows: unknown[]) {
    const reference = remaining.get(id);
    expect(reference?.sources, id).toEqual([source]);
    expect(rows, id).toEqual(reference?.rows);
    remaining.delete(id);
    return reference;
  }
  const net = async (client: PoolClient, from: string, until: string) =>
    (
      await client.query(
        `
      SELECT (sum(centavos) / 100.0)::numeric(14,2)::text AS valor, 'BRL' AS unidade
      FROM ia01.nf WHERE emissao >= $1 AND emissao < $2`,
        [from, until],
      )
    ).rows;
  const january = await net(south, "2026-01-01", "2026-02-01");
  check("aj_nf_sul/0", "south", january);
  check("res_revogada/0", "south", january);
  check("aj_nf_sul/1", "north", await net(north, "2026-01-01", "2026-02-01"));
  check("aj_periodo/1", "south", await net(south, "2026-03-01", "2026-04-01"));
  check("res_saldo/0", "south", await net(south, "2026-03-05", "2026-03-06"));
  check("res_receita/0", "north", await net(north, "2026-04-01", "2026-05-01"));
  check(
    "res_receita/1",
    "north",
    (
      await north.query(`
    SELECT nf,centavos AS valor FROM ia01.nf
    WHERE emissao >= DATE '2026-04-01' AND emissao < DATE '2026-05-01'
      AND centavos IS NULL ORDER BY nf`)
    ).rows,
  );
  check(
    "res_sem_notas/0",
    "north",
    (
      await north.query(`
    SELECT nf FROM ia01.nf
    WHERE emissao >= DATE '2026-02-01' AND emissao < DATE '2026-03-01' ORDER BY nf`)
    ).rows,
  );
  check(
    "aj_quantidade/0",
    "south",
    (
      await south.query(`
    SELECT sum(quantidade)::integer AS valor,'UN' AS unidade
    FROM ia01.item JOIN ia01.nf USING(empresa,nf)
    WHERE emissao >= DATE '2026-01-01' AND emissao < DATE '2026-02-01'`)
    ).rows,
  );
  check(
    "aj_vencimento/0",
    "south",
    (
      await south.query(`
    SELECT (sum(centavos) / 100.0)::numeric(14,2)::text AS valor,'BRL' AS unidade
    FROM ia01.titulo WHERE vencimento < DATE '2026-01-10'
      AND (pagamento IS NULL OR pagamento > DATE '2026-01-10')`)
    ).rows,
  );
  const page = await south.query(`
    SELECT nf,(centavos / 100.0)::numeric(14,2)::text AS valor
    FROM ia01.nf WHERE emissao >= DATE '2026-01-01' AND emissao < DATE '2026-02-01'
    ORDER BY nf LIMIT 3`);
  const partial = check("res_pagina/0", "south", page.rows.slice(0, 2));
  expect(partial?.behavior?.requiredPage).toEqual({
    page: 1,
    pageSize: 2,
    hasNextPage: page.rows.length > 2,
  });
  expect([...remaining.keys()]).toEqual([]);
}

it("materializa duas fontes locais vazias e confere cada turno factual por SQL independente", async () => {
  const base = new URL(personaV2TestDatabaseUrl());
  if (
    process.env.NODE_ENV !== "test" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
  ) {
    throw new Error("Disposable loopback fixture required");
  }
  const admin = new pg.Pool({ connectionString: new URL("/postgres", base).href });
  try {
    await withSource(admin, base, (south) =>
      withSource(admin, base, async (north) => {
        await expect(prepareBusinessFixture(south, south)).rejects.toThrow(/distinct/);
        vi.stubEnv("NODE_ENV", "development");
        try {
          await expect(prepareBusinessFixture(south, north)).rejects.toThrow(/disposable/);
        } finally {
          vi.unstubAllEnvs();
        }
        await north.query("BEGIN");
        await expect(prepareBusinessFixture(south, north)).rejects.toThrow(/idle/);
        expect(north.getTransactionStatus()).toBe("T");
        await north.query("ROLLBACK");
        await prepareBusinessFixture(south, north);
        await expect(prepareBusinessFixture(south, north)).rejects.toThrow(/empty/);
        for (const [client, company, items, titles] of [
          [south, "Sul", 7, 4],
          [north, "Norte", 8, 0],
        ] as const) {
          const result = await client.query(`
          SELECT empresa,count(*)::integer AS invoices,
            (SELECT count(*)::integer FROM ia01.item) AS items,
            (SELECT count(*)::integer FROM ia01.titulo) AS titles
          FROM ia01.nf GROUP BY empresa`);
          expect(result.rows).toEqual([{ empresa: company, invoices: 6, items, titles }]);
        }
        await verifyFacts(south, north);
      }),
    );
  } finally {
    await admin.end();
  }
}, 60000);
