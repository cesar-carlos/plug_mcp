import { classifyExpansion } from "./migration-package.js";

export type GestaoMigrationKind = "online_expand" | "maintenance";

export interface GestaoMigrationInstruction {
  readonly file: "0058_gestao_stage2.sql" | "0059_gestao_stage3.sql" | "0060_gestao_action.sql";
  readonly summary: string;
  readonly kind: GestaoMigrationKind;
  readonly reason: string;
  readonly expandSql?: string;
}

export const GESTAO_MIGRATION_INSTRUCTIONS: readonly GestaoMigrationInstruction[] = [
  {
    file: "0058_gestao_stage2.sql",
    summary: "CREATE TABLE gestao_fonte_client_v2",
    kind: "maintenance",
    reason: "CHECK de comprimento e ausência de FK deliberada não cabem na gramática de expansão.",
    expandSql:
      "CREATE TABLE gestao_fonte_client_v2 (fonte_id uuid PRIMARY KEY, persona_id uuid NOT NULL);",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "CREATE INDEX gestao_fonte_client_persona_idx",
    kind: "online_expand",
    reason: "Índice simples; expansão online usa CREATE INDEX CONCURRENTLY fora da transação.",
    expandSql:
      "CREATE INDEX gestao_fonte_client_persona_idx ON gestao_fonte_client_v2 (persona_id);",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "REVOKE gestao_fonte_client_v2",
    kind: "maintenance",
    reason: "REVOKE e privilégios exigem manutenção programada.",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "CREATE TABLE gestao_fonte_preview_v2",
    kind: "maintenance",
    reason: "CHECKs de prazo, UNIQUE e coluna cifrada exigem manutenção.",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "CREATE INDEX gestao_fonte_preview_expiry_idx",
    kind: "online_expand",
    reason: "Índice simples de expiração.",
    expandSql:
      "CREATE INDEX gestao_fonte_preview_expiry_idx ON gestao_fonte_preview_v2 (expires_at);",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "CREATE INDEX gestao_fonte_preview_persona_idx",
    kind: "online_expand",
    reason: "Índice simples por persona.",
    expandSql:
      "CREATE INDEX gestao_fonte_preview_persona_idx ON gestao_fonte_preview_v2 (persona_id);",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "CREATE TABLE gestao_fonte_attempt_v2",
    kind: "maintenance",
    reason: "CHECKs de estado e UNIQUE. Sem FK para fonte de propósito.",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "CREATE INDEX gestao_fonte_attempt_persona_idx",
    kind: "online_expand",
    reason: "Índice simples de comprovantes.",
    expandSql:
      "CREATE INDEX gestao_fonte_attempt_persona_idx ON gestao_fonte_attempt_v2 (persona_id);",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "Funções e gatilhos de prévia e comprovante",
    kind: "maintenance",
    reason: "Gatilhos, inclusive do cofre, exigem procedimento homologado.",
  },
  {
    file: "0058_gestao_stage2.sql",
    summary: "Inventário do cofre para contexto_enc da prévia",
    kind: "maintenance",
    reason: "Alterar persona_vault_rewrap_v2 e o teto de table_index recusa rotação em andamento.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE TABLE gestao_user_identity_v2",
    kind: "maintenance",
    reason: "UNIQUE composto e CHECKs de identidade User.",
    expandSql:
      "CREATE TABLE gestao_user_identity_v2 (id uuid PRIMARY KEY, hub_origin text NOT NULL);",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE TABLE gestao_user_token_v2",
    kind: "maintenance",
    reason: "FK para identidade User e UNIQUE de token_hash.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE INDEX gestao_user_token_user_idx",
    kind: "online_expand",
    reason: "Índice simples de tokens User.",
    expandSql: "CREATE INDEX gestao_user_token_user_idx ON gestao_user_token_v2 (user_id);",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE TABLE gestao_persona_account_link_v2",
    kind: "maintenance",
    reason: "FK para persona e UNIQUE versionado do vínculo.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE TABLE gestao_token_grant_v2",
    kind: "maintenance",
    reason: "FKs, CHECKs de perfil e coluna cifrada grant_enc.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE TABLE gestao_consent_v2",
    kind: "maintenance",
    reason: "Consentimento separado do JSON estrito de permissões atuais.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE TABLE gestao_user_oauth_v2",
    kind: "maintenance",
    reason: "FK composta, CHECKs e cifra conteudo_enc.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "CREATE TABLE gestao_user_audit_v2",
    kind: "maintenance",
    reason: "FK para User e auditoria independente de persona.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "Gatilhos de imutabilidade, rewrap e invalidação do originador",
    kind: "maintenance",
    reason: "Gatilhos e argumentos de trigger exigem manutenção.",
  },
  {
    file: "0059_gestao_stage3.sql",
    summary: "Inventário do cofre para grant_enc e conteudo_enc",
    kind: "maintenance",
    reason: "Append ao rewrap recusa rotação em andamento; não cabe na expansão online.",
  },
  {
    file: "0060_gestao_action.sql",
    summary: "CREATE TABLE gestao_action_v2",
    kind: "online_expand",
    reason: "Tabela independente para consumo único de intenções.",
    expandSql:
      "CREATE TABLE gestao_action_v2 (id uuid PRIMARY KEY, scope_hash text NOT NULL, credential_hash text NOT NULL, definition_hash text NOT NULL, session_hash text NOT NULL, created_at timestamptz NOT NULL, claimed_at timestamptz, execution_id text, cancel_at timestamptz);",
  },
];

export const classifyGestaoExpandSql = (sql: string): GestaoMigrationKind => {
  try {
    classifyExpansion(sql, []);
    return "online_expand";
  } catch {
    return "maintenance";
  }
};
