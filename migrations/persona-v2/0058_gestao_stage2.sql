-- Stage 2 management storage. No FK to fonte: receipts never block eligible local deletion.
CREATE TABLE gestao_fonte_client_v2 (
 fonte_id uuid PRIMARY KEY,
 persona_id uuid NOT NULL,
 hub_origin text NOT NULL CHECK(length(hub_origin) BETWEEN 1 AND 500),
 hub_client_id text NOT NULL CHECK(length(hub_client_id) BETWEEN 1 AND 200),
 identity_revision integer NOT NULL CHECK(identity_revision>0),
 verified_at timestamptz NOT NULL
);
CREATE INDEX gestao_fonte_client_persona_idx ON gestao_fonte_client_v2(persona_id,hub_client_id);
REVOKE ALL ON gestao_fonte_client_v2 FROM PUBLIC;

CREATE TABLE gestao_fonte_preview_v2 (
 id uuid PRIMARY KEY,
 persona_id uuid NOT NULL,
 owner_id uuid NOT NULL,
 attempt_id uuid NOT NULL UNIQUE,
 hub_origin text NOT NULL CHECK(length(hub_origin) BETWEEN 1 AND 500),
 source_client_id text NOT NULL CHECK(length(source_client_id) BETWEEN 1 AND 200),
 revision integer NOT NULL CHECK(revision>0),
 contexto_enc text NOT NULL,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 cancelled_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '15 minutes'),
 CHECK(consumed_at IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX gestao_fonte_preview_expiry_idx ON gestao_fonte_preview_v2(expires_at,id);
CREATE INDEX gestao_fonte_preview_persona_idx ON gestao_fonte_preview_v2(persona_id,id);
REVOKE ALL ON gestao_fonte_preview_v2 FROM PUBLIC;

CREATE TABLE gestao_fonte_attempt_v2 (
 attempt_id uuid PRIMARY KEY,
 persona_id uuid NOT NULL,
 owner_id uuid NOT NULL,
 fonte_id uuid,
 content_hash text NOT NULL CHECK(content_hash ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('preview','committed','uncertain','cancelled','expired')),
 resultado jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(resultado)='object' AND octet_length(resultado::text)<=4096),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(persona_id,attempt_id)
);
CREATE INDEX gestao_fonte_attempt_persona_idx ON gestao_fonte_attempt_v2(persona_id,created_at);
REVOKE ALL ON gestao_fonte_attempt_v2 FROM PUBLIC;

CREATE FUNCTION guard_gestao_fonte_preview_v2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND public.persona_vault_rewrap_allowed_v2(TG_RELID,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.consumed_at IS NULL AND OLD.cancelled_at IS NULL AND OLD.expires_at>clock_timestamp() THEN
   RAISE EXCEPTION 'Live management preview cannot be removed';
  END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id,NEW.persona_id,NEW.owner_id,NEW.attempt_id,NEW.hub_origin,NEW.source_client_id,NEW.revision,NEW.contexto_enc,NEW.created_at,NEW.expires_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.persona_id,OLD.owner_id,OLD.attempt_id,OLD.hub_origin,OLD.source_client_id,OLD.revision,OLD.contexto_enc,OLD.created_at,OLD.expires_at)
   THEN RAISE EXCEPTION 'Management preview identity is immutable'; END IF;
  RETURN NEW;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_vault_key_v2 BEFORE INSERT OR UPDATE ON gestao_fonte_preview_v2
 FOR EACH ROW EXECUTE FUNCTION persona_vault_key_gate_v2('contexto_enc');
CREATE TRIGGER gestao_fonte_preview_integrity_v2 BEFORE INSERT OR UPDATE OR DELETE ON gestao_fonte_preview_v2
 FOR EACH ROW EXECUTE FUNCTION guard_gestao_fonte_preview_v2();

CREATE FUNCTION guard_gestao_fonte_attempt_v2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.state='uncertain' THEN RAISE EXCEPTION 'Uncertain attempt receipt is retained'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.attempt_id,NEW.persona_id,NEW.owner_id,NEW.content_hash,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.attempt_id,OLD.persona_id,OLD.owner_id,OLD.content_hash,OLD.created_at)
   THEN RAISE EXCEPTION 'Attempt receipt identity is immutable'; END IF;
  IF OLD.state='uncertain' AND NEW.state IS DISTINCT FROM OLD.state AND NEW.state NOT IN ('committed','cancelled','expired')
   THEN RAISE EXCEPTION 'Invalid uncertain attempt transition'; END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gestao_fonte_attempt_integrity_v2 BEFORE INSERT OR UPDATE OR DELETE ON gestao_fonte_attempt_v2
 FOR EACH ROW EXECUTE FUNCTION guard_gestao_fonte_attempt_v2();

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM persona_vault_rotation_v2 WHERE status='running') THEN
  RAISE EXCEPTION 'Finish the active vault rotation before management stage 2 migration';
 END IF;
END $$;
ALTER TABLE persona_vault_rotation_v2 DROP CONSTRAINT persona_vault_rotation_v2_table_index_check;
ALTER TABLE persona_vault_rotation_v2 ADD CHECK(table_index BETWEEN 0 AND 14);
DO $$
DECLARE body text; changed text;
BEGIN
 SELECT prosrc INTO body FROM pg_proc WHERE oid='public.persona_vault_rewrap_v2(uuid,text,jsonb,jsonb,jsonb)'::regprocedure;
 changed := replace(body, E' ) v(t,f,k) WHERE v.t=table_name;',
 E' ,(''gestao_fonte_preview_v2'',ARRAY[''contexto_enc''],ARRAY[''id''])\n ) v(t,f,k) WHERE v.t=table_name;');
 IF changed=body THEN RAISE EXCEPTION 'Vault target inventory differs'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.persona_vault_rewrap_v2(run_id uuid,table_name text,row_key jsonb,expected jsonb,replacements jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS %L',changed);
END $$;
