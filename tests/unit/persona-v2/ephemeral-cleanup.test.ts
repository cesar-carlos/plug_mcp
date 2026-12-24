import { expect, it } from "vitest";
import { emptyEphemeralCleanupCounts } from "../../../src/domain/ports/persona-ephemeral-worker.port.js";
import {
  EPHEMERAL_EXPIRY_TABLES,
  ephemeralOauthFamilyGuardSql,
} from "../../../src/infrastructure/persistence/persona-v2/ephemeral-worker.js";

const table = (key: (typeof EPHEMERAL_EXPIRY_TABLES)[number]["key"]) =>
  EPHEMERAL_EXPIRY_TABLES.find((item) => item.key === key);

it("OAuth de gestão entra no lote efêmero com a mesma guarda de família, sem TTL de consumed_at", () => {
  const oauth = table("oauthRecords");
  const gestaoOauth = table("gestaoUserOauthRecords");
  expect(oauth?.table).toBe("oauth_registro_v2");
  expect(oauth?.family).toEqual({
    grantTable: "oauth_concessao_v2",
    recordGrantColumn: "concessao_id",
    recordOwnerColumn: "persona_id",
    grantOwnerColumn: "persona_id",
  });
  expect(gestaoOauth?.table).toBe("gestao_user_oauth_v2");
  expect(gestaoOauth?.id).toBe("id_hash");
  expect(gestaoOauth?.family).toEqual({
    grantTable: "gestao_token_grant_v2",
    recordGrantColumn: "grant_id",
    recordOwnerColumn: "user_id",
    grantOwnerColumn: "user_id",
  });
  if (!oauth?.family || !gestaoOauth?.family) {
    throw new Error("OAuth family guards missing from ephemeral inventory.");
  }
  const oauthGuard = ephemeralOauthFamilyGuardSql("oauth_registro_v2", oauth.family);
  const gestaoGuard = ephemeralOauthFamilyGuardSql("gestao_user_oauth_v2", gestaoOauth.family);
  expect(oauthGuard).toContain("expires_at<=LEAST($1::timestamptz,clock_timestamp())");
  expect(gestaoGuard).toContain("expires_at<=LEAST($1::timestamptz,clock_timestamp())");
  expect(oauthGuard).not.toContain("consumed_at");
  expect(gestaoGuard).not.toContain("consumed_at");
  const tables = EPHEMERAL_EXPIRY_TABLES.map((item) => item.table);
  expect(tables).not.toContain("gestao_fonte_attempt_v2");
  expect(tables).not.toContain("gestao_token_grant_v2");
  expect(tables).not.toContain("gestao_fonte_client_v2");
  expect(tables).not.toContain("operacao_v2");
  expect(table("gestaoPreviews")?.table).toBe("gestao_fonte_preview_v2");
  expect(emptyEphemeralCleanupCounts().gestaoUserOauthRecords).toBe(0);
});
