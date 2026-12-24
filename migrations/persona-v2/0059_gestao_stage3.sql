-- Stage 3 durable management grants. Separate from persona_token.permissoes JSON.
CREATE TABLE gestao_user_identity_v2 (
 id uuid PRIMARY KEY,
 hub_origin text NOT NULL CHECK(length(hub_origin) BETWEEN 1 AND 500),
 hub_user_id text NOT NULL CHECK(length(hub_user_id) BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(hub_origin,hub_user_id)
);
REVOKE ALL ON gestao_user_identity_v2 FROM PUBLIC;

CREATE TABLE gestao_user_token_v2 (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES gestao_user_identity_v2(id),
 nome text NOT NULL CHECK(length(nome) BETWEEN 1 AND 200),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz,
 revoked_at timestamptz,
 authorization_version integer NOT NULL DEFAULT 1 CHECK(authorization_version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(user_id,id)
);
CREATE INDEX gestao_user_token_user_idx ON gestao_user_token_v2(user_id);
REVOKE ALL ON gestao_user_token_v2 FROM PUBLIC;

CREATE TABLE gestao_persona_account_link_v2 (
 id uuid PRIMARY KEY,
 persona_id uuid NOT NULL REFERENCES persona(id),
 hub_origin text NOT NULL CHECK(length(hub_origin) BETWEEN 1 AND 500),
 hub_client_id text NOT NULL CHECK(length(hub_client_id) BETWEEN 1 AND 200),
 version integer NOT NULL CHECK(version>0),
 status text NOT NULL CHECK(status IN ('active','unlinked','revoked')),
 linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 unlinked_at timestamptz,
 UNIQUE(persona_id,id),
 UNIQUE(persona_id,hub_origin,hub_client_id,version)
);
CREATE INDEX gestao_persona_account_link_lookup_idx ON gestao_persona_account_link_v2(persona_id,status);
REVOKE ALL ON gestao_persona_account_link_v2 FROM PUBLIC;

CREATE TABLE gestao_token_grant_v2 (
 id uuid PRIMARY KEY,
 profile text NOT NULL CHECK(profile IN ('persona','gestao')),
 originator_kind text NOT NULL CHECK(originator_kind IN ('persona_token','gestao_token')),
 originator_id uuid NOT NULL,
 originator_version integer NOT NULL CHECK(originator_version>0),
 persona_id uuid,
 user_id uuid,
 account_link_id uuid,
 grant_enc text NOT NULL,
 expires_at timestamptz,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((profile='persona' AND persona_id IS NOT NULL AND user_id IS NULL)
  OR (profile='gestao' AND user_id IS NOT NULL AND persona_id IS NULL)),
 CHECK((originator_kind='persona_token' AND persona_id IS NOT NULL)
  OR (originator_kind='gestao_token' AND user_id IS NOT NULL)),
 UNIQUE(user_id,id),
 FOREIGN KEY(persona_id,account_link_id) REFERENCES gestao_persona_account_link_v2(persona_id,id),
 FOREIGN KEY(user_id) REFERENCES gestao_user_identity_v2(id)
);
CREATE INDEX gestao_token_grant_originator_idx ON gestao_token_grant_v2(originator_kind,originator_id,originator_version);
CREATE INDEX gestao_token_grant_persona_idx ON gestao_token_grant_v2(persona_id,id);
CREATE INDEX gestao_token_grant_user_idx ON gestao_token_grant_v2(user_id,id);
REVOKE ALL ON gestao_token_grant_v2 FROM PUBLIC;

CREATE TABLE gestao_consent_v2 (
 id uuid PRIMARY KEY,
 profile text NOT NULL CHECK(profile IN ('persona','gestao')),
 originator_kind text NOT NULL CHECK(originator_kind IN ('persona_token','gestao_token')),
 originator_id uuid NOT NULL,
 originator_version integer NOT NULL CHECK(originator_version>0),
 selection jsonb NOT NULL CHECK(jsonb_typeof(selection)='object'),
 expires_at timestamptz,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX gestao_consent_originator_idx ON gestao_consent_v2(originator_kind,originator_id,originator_version);
REVOKE ALL ON gestao_consent_v2 FROM PUBLIC;

CREATE TABLE gestao_user_oauth_v2 (
 id_hash text PRIMARY KEY CHECK(id_hash ~ '^[a-f0-9]{64}$'),
 user_id uuid REFERENCES gestao_user_identity_v2(id),
 grant_id uuid,
 tipo text NOT NULL CHECK(tipo IN ('transaction','code','access_token','refresh_token')),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 conteudo_enc text NOT NULL,
 CHECK(grant_id IS NULL OR user_id IS NOT NULL),
 CHECK(tipo='transaction' OR (user_id IS NOT NULL AND grant_id IS NOT NULL)),
 FOREIGN KEY(user_id,grant_id) REFERENCES gestao_token_grant_v2(user_id,id)
);
CREATE INDEX gestao_user_oauth_expiry_idx ON gestao_user_oauth_v2(expires_at,id_hash);
REVOKE ALL ON gestao_user_oauth_v2 FROM PUBLIC;

CREATE TABLE gestao_user_audit_v2 (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES gestao_user_identity_v2(id),
 evento text NOT NULL CHECK(length(evento) BETWEEN 1 AND 200),
 origem text NOT NULL CHECK(length(origem) BETWEEN 1 AND 50),
 sucesso boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX gestao_user_audit_user_idx ON gestao_user_audit_v2(user_id,created_at);
REVOKE ALL ON gestao_user_audit_v2 FROM PUBLIC;

CREATE FUNCTION guard_gestao_token_grant_v2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Management grant history is permanent'; END IF;
 IF TG_OP='UPDATE' AND public.persona_vault_rewrap_allowed_v2(TG_RELID,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id,NEW.profile,NEW.originator_kind,NEW.originator_id,NEW.originator_version,NEW.persona_id,NEW.user_id,NEW.account_link_id,NEW.grant_enc,NEW.expires_at,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.profile,OLD.originator_kind,OLD.originator_id,OLD.originator_version,OLD.persona_id,OLD.user_id,OLD.account_link_id,OLD.grant_enc,OLD.expires_at,OLD.created_at)
   THEN RAISE EXCEPTION 'Management grant identity is immutable'; END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
   THEN RAISE EXCEPTION 'Management grant revocation is permanent'; END IF;
  RETURN NEW;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_vault_key_v2 BEFORE INSERT OR UPDATE ON gestao_token_grant_v2
 FOR EACH ROW EXECUTE FUNCTION persona_vault_key_gate_v2('grant_enc');
CREATE TRIGGER gestao_token_grant_integrity_v2 BEFORE INSERT OR UPDATE OR DELETE ON gestao_token_grant_v2
 FOR EACH ROW EXECUTE FUNCTION guard_gestao_token_grant_v2();

CREATE FUNCTION guard_gestao_user_oauth_v2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND public.persona_vault_rewrap_allowed_v2(TG_RELID,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id_hash,NEW.user_id,NEW.grant_id,NEW.tipo,NEW.conteudo_enc,NEW.expires_at)
   IS DISTINCT FROM ROW(OLD.id_hash,OLD.user_id,OLD.grant_id,OLD.tipo,OLD.conteudo_enc,OLD.expires_at)
   THEN RAISE EXCEPTION 'Management oauth record identity is immutable'; END IF;
  RETURN NEW;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_vault_key_v2 BEFORE INSERT OR UPDATE ON gestao_user_oauth_v2
 FOR EACH ROW EXECUTE FUNCTION persona_vault_key_gate_v2('conteudo_enc');
CREATE TRIGGER gestao_user_oauth_integrity_v2 BEFORE INSERT OR UPDATE OR DELETE ON gestao_user_oauth_v2
 FOR EACH ROW EXECUTE FUNCTION guard_gestao_user_oauth_v2();

CREATE FUNCTION revoke_gestao_on_originator_v2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.authorization_version IS DISTINCT FROM OLD.authorization_version
  OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
  UPDATE gestao_token_grant_v2 SET revoked_at=COALESCE(revoked_at,clock_timestamp())
   WHERE originator_id=NEW.id AND revoked_at IS NULL
    AND originator_kind=TG_ARGV[0];
  UPDATE gestao_consent_v2 SET revoked_at=COALESCE(revoked_at,clock_timestamp())
   WHERE originator_id=NEW.id AND revoked_at IS NULL
    AND originator_kind=TG_ARGV[0];
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gestao_revoke_on_persona_token_v2 AFTER UPDATE ON persona_token
 FOR EACH ROW EXECUTE FUNCTION revoke_gestao_on_originator_v2('persona_token');
CREATE TRIGGER gestao_revoke_on_user_token_v2 AFTER UPDATE ON gestao_user_token_v2
 FOR EACH ROW EXECUTE FUNCTION revoke_gestao_on_originator_v2('gestao_token');

CREATE FUNCTION guard_gestao_user_audit_v2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR TG_OP='UPDATE' THEN RAISE EXCEPTION 'Management user audit is append-only'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gestao_user_audit_immutable_v2 BEFORE UPDATE OR DELETE ON gestao_user_audit_v2
 FOR EACH ROW EXECUTE FUNCTION guard_gestao_user_audit_v2();

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM persona_vault_rotation_v2 WHERE status='running') THEN
  RAISE EXCEPTION 'Finish the active vault rotation before management stage 3 migration';
 END IF;
END $$;
ALTER TABLE persona_vault_rotation_v2 DROP CONSTRAINT persona_vault_rotation_v2_table_index_check;
ALTER TABLE persona_vault_rotation_v2 ADD CHECK(table_index BETWEEN 0 AND 16);
DO $$
DECLARE body text; changed text;
BEGIN
 SELECT prosrc INTO body FROM pg_proc WHERE oid='public.persona_vault_rewrap_v2(uuid,text,jsonb,jsonb,jsonb)'::regprocedure;
 changed := replace(body, E' ) v(t,f,k) WHERE v.t=table_name;',
 E' ,(''gestao_token_grant_v2'',ARRAY[''grant_enc''],ARRAY[''id'']),(''gestao_user_oauth_v2'',ARRAY[''conteudo_enc''],ARRAY[''id_hash''])\n ) v(t,f,k) WHERE v.t=table_name;');
 IF changed=body THEN RAISE EXCEPTION 'Vault target inventory differs'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.persona_vault_rewrap_v2(run_id uuid,table_name text,row_key jsonb,expected jsonb,replacements jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS %L',changed);
END $$;
