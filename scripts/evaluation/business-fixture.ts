import { Socket } from "node:net";
import type { PoolClient } from "pg";
import { personaBusinessSeed } from "../../tests/evaluation/persona-v2-business-cases.js";

const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function checkClient(client: PoolClient) {
  const socket = client.connection.stream;
  if (
    process.env.NODE_ENV !== "test" ||
    !/^se7e_persona_[a-f0-9]{12}_test$/.test(client.database ?? "") ||
    !(client.host === "localhost" || loopback.has(client.host)) ||
    !(socket instanceof Socket) ||
    !loopback.has(socket.remoteAddress ?? "") ||
    client.getTransactionStatus() !== "I"
  ) {
    throw new Error("Expected an idle, local, disposable test connection");
  }
}

async function checkFresh(client: PoolClient) {
  const { rows } = await client.query<{ fresh: boolean }>(
    `
    SELECT pg_catalog.current_database() = $1 AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
    ) AS fresh`,
    [client.database],
  );
  if (rows[0]?.fresh !== true) throw new Error("Expected an empty fixture database");
}

async function seed(client: PoolClient, company: "Sul" | "Norte") {
  const { invoices, receivables } = personaBusinessSeed();
  await client.query(`
    SET LOCAL lock_timeout = '2s';
    SET LOCAL search_path = pg_catalog;
    CREATE SCHEMA ia01;
    CREATE TABLE ia01.nf (
      empresa text NOT NULL, nf integer NOT NULL, emissao date NOT NULL,
      centavos integer, PRIMARY KEY (empresa, nf)
    );
    CREATE TABLE ia01.item (
      empresa text NOT NULL, nf integer NOT NULL, sequencia integer NOT NULL,
      quantidade integer NOT NULL, PRIMARY KEY (empresa, nf, sequencia),
      FOREIGN KEY (empresa, nf) REFERENCES ia01.nf (empresa, nf)
    );
    CREATE TABLE ia01.titulo (
      id integer PRIMARY KEY, vencimento date NOT NULL, centavos integer NOT NULL,
      pagamento date
    )`);
  for (const invoice of invoices) {
    if (invoice.company !== company) continue;
    await client.query("INSERT INTO ia01.nf (empresa,nf,emissao,centavos) VALUES ($1,$2,$3,$4)", [
      company,
      invoice.nf,
      invoice.date,
      invoice.cents,
    ]);
    for (const [index, quantity] of invoice.quantities.entries()) {
      await client.query(
        "INSERT INTO ia01.item (empresa,nf,sequencia,quantidade) VALUES ($1,$2,$3,$4)",
        [company, invoice.nf, index + 1, quantity],
      );
    }
  }
  if (company === "Sul") {
    for (const [index, title] of receivables.entries()) {
      await client.query(
        "INSERT INTO ia01.titulo (id,vencimento,centavos,pagamento) VALUES ($1,$2,$3,$4)",
        [index + 1, title.due, title.cents, title.paidOn],
      );
    }
  }
}

/** Dedicated fixture clients only. The controller must dispose both databases on any failure. */
export async function prepareBusinessFixture(south: PoolClient, north: PoolClient): Promise<void> {
  checkClient(south);
  checkClient(north);
  if (south.database === north.database && south.port === north.port) {
    throw new Error("Expected two distinct fixture databases");
  }
  await checkFresh(south);
  await checkFresh(north);
  try {
    await south.query("BEGIN");
    await north.query("BEGIN");
    await seed(south, "Sul");
    await seed(north, "Norte");
    await south.query("COMMIT");
    await north.query("COMMIT");
  } catch (error) {
    await Promise.allSettled([south, north].map((client) => client.query("ROLLBACK")));
    throw error;
  }
}
