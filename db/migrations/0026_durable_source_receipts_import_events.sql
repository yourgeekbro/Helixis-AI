-- P77: tenant-scoped durable source receipts and append-only import event chains.
-- Payloads and clinical data are never stored; only source identity metadata and digests.
CREATE TABLE IF NOT EXISTS public.helixis_source_receipts (
 tenant_id TEXT NOT NULL CHECK(length(trim(tenant_id)) BETWEEN 1 AND 128),
 receipt_id TEXT NOT NULL CHECK(length(trim(receipt_id)) BETWEEN 1 AND 160),
 import_id TEXT NOT NULL CHECK(length(trim(import_id)) BETWEEN 1 AND 160),
 integration_registration_id TEXT NOT NULL CHECK(length(trim(integration_registration_id)) BETWEEN 1 AND 128),
 connection_authorization_id TEXT NOT NULL CHECK(length(trim(connection_authorization_id)) BETWEEN 1 AND 128),
 publisher_ref TEXT NOT NULL CHECK(length(trim(publisher_ref)) BETWEEN 1 AND 200),
 integration_ref TEXT NOT NULL CHECK(length(trim(integration_ref)) BETWEEN 1 AND 200),
 connector_version TEXT NOT NULL CHECK(length(trim(connector_version)) BETWEEN 1 AND 64),
 artifact_digest TEXT NOT NULL CHECK(artifact_digest ~ '^sha256:[a-f0-9]{64}$'),
 source_system_ref TEXT NOT NULL CHECK(length(trim(source_system_ref)) BETWEEN 1 AND 256),
 source_instance_ref TEXT NOT NULL CHECK(length(trim(source_instance_ref)) BETWEEN 1 AND 256),
 source_record_ref TEXT NOT NULL CHECK(length(trim(source_record_ref)) BETWEEN 1 AND 512),
 source_record_version TEXT NOT NULL CHECK(length(trim(source_record_version)) BETWEEN 1 AND 256),
 payload_digest TEXT NOT NULL CHECK(payload_digest ~ '^sha256:[a-f0-9]{64}$'),
 payload_media_type TEXT NOT NULL CHECK(length(trim(payload_media_type)) BETWEEN 1 AND 128),
 received_at TIMESTAMPTZ NOT NULL, source_created_at TIMESTAMPTZ, source_updated_at TIMESTAMPTZ,
 coverage JSONB NOT NULL CHECK(jsonb_typeof(coverage)='object'),
 idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 200),
 receipt_fingerprint TEXT NOT NULL CHECK(receipt_fingerprint ~ '^sha256:[a-f0-9]{64},
 PRIMARY KEY(tenant_id,receipt_id),
 UNIQUE(tenant_id,import_id),
 UNIQUE(tenant_id,integration_registration_id,idempotency_key),
 FOREIGN KEY(tenant_id,integration_registration_id)
  REFERENCES public.helixis_integration_registrations(tenant_id,registration_id),
 FOREIGN KEY(tenant_id,integration_registration_id,connection_authorization_id)
  REFERENCES public.helixis_institution_connection_authorizations(tenant_id,registration_id,authorization_id)
);
CREATE INDEX IF NOT EXISTS helixis_source_receipts_registration_received_idx
 ON public.helixis_source_receipts(tenant_id,integration_registration_id,received_at DESC);
CREATE INDEX IF NOT EXISTS helixis_source_receipts_source_record_idx
 ON public.helixis_source_receipts(tenant_id,source_system_ref,source_instance_ref,source_record_ref);

CREATE TABLE IF NOT EXISTS public.helixis_import_events (
 tenant_id TEXT NOT NULL, import_id TEXT NOT NULL, receipt_id TEXT NOT NULL,
 event_id TEXT NOT NULL CHECK(length(trim(event_id)) BETWEEN 1 AND 160),
 sequence INTEGER NOT NULL CHECK(sequence>=1),
 event_type TEXT NOT NULL CHECK(event_type IN ('RECEIPT_RECORDED','TRANSPORT_VALIDATION_PASSED',
  'TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_COMMITTED','IMPORT_REJECTED')),
 occurred_at TIMESTAMPTZ NOT NULL,
 idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 200),
 previous_event_id TEXT, reason_code TEXT, validation_report_ref TEXT,
 event_fingerprint TEXT NOT NULL CHECK(event_fingerprint ~ '^sha256:[a-f0-9]{64},
 PRIMARY KEY(tenant_id,import_id,event_id), UNIQUE(tenant_id,import_id,sequence),
 UNIQUE(tenant_id,import_id,idempotency_key),
 FOREIGN KEY(tenant_id,receipt_id) REFERENCES public.helixis_source_receipts(tenant_id,receipt_id),
 FOREIGN KEY(tenant_id,import_id) REFERENCES public.helixis_source_receipts(tenant_id,import_id),
 CHECK((sequence=1 AND event_type='RECEIPT_RECORDED' AND previous_event_id IS NULL)
  OR (sequence>1 AND event_type<>'RECEIPT_RECORDED' AND previous_event_id IS NOT NULL)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  OR (reason_code IS NOT NULL AND length(trim(reason_code)) BETWEEN 1 AND 128)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED')
  OR (validation_report_ref IS NOT NULL AND length(trim(validation_report_ref)) BETWEEN 1 AND 512))
);
CREATE INDEX IF NOT EXISTS helixis_import_events_history_idx
 ON public.helixis_import_events(tenant_id,import_id,sequence);

DO $$
DECLARE t TEXT;
BEGIN
 FOREACH t IN ARRAY ARRAY['helixis_source_receipts','helixis_import_events'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_tenant_policy',t);
  EXECUTE format('CREATE POLICY %I ON public.%I USING (tenant_id=current_setting(''helixis.tenant_id'',true)) WITH CHECK (tenant_id=current_setting(''helixis.tenant_id'',true))',t||'_tenant_policy',t);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.helixis_reject_source_import_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN RAISE EXCEPTION 'source receipt and import history is append-only' USING ERRCODE='P0001'; END $$;
DROP TRIGGER IF EXISTS helixis_source_receipts_immutable ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipts_immutable BEFORE UPDATE OR DELETE ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();
DROP TRIGGER IF EXISTS helixis_import_events_immutable ON public.helixis_import_events;
CREATE TRIGGER helixis_import_events_immutable BEFORE UPDATE OR DELETE ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();

CREATE OR REPLACE FUNCTION public.helixis_validate_source_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE r RECORD; effective TIMESTAMPTZ; expiry TIMESTAMPTZ; auth_status TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('source-receipt:'||NEW.tenant_id||':'||NEW.integration_registration_id,0));
 SELECT publisher_ref,integration_ref,connector_version INTO r FROM public.helixis_integration_registrations
  WHERE tenant_id=NEW.tenant_id AND registration_id=NEW.integration_registration_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'source receipt registration not found' USING ERRCODE='P0001'; END IF;
 SELECT a.effective_at,a.expires_at,e.to_status INTO effective,expiry,auth_status
 FROM public.helixis_institution_connection_authorizations a
 JOIN LATERAL(SELECT to_status FROM public.helixis_institution_connection_authorization_events
  WHERE tenant_id=a.tenant_id AND authorization_id=a.authorization_id ORDER BY state_version DESC LIMIT 1)e ON TRUE
 WHERE a.tenant_id=NEW.tenant_id AND a.registration_id=NEW.integration_registration_id
  AND a.authorization_id=NEW.connection_authorization_id;
 IF NOT FOUND OR auth_status<>'AUTHORIZED' OR effective>NEW.received_at OR expiry<=NEW.received_at THEN
  RAISE EXCEPTION 'source receipt requires a current authorized institutional connection' USING ERRCODE='P0001';
 END IF;
 IF NEW.publisher_ref<>r.publisher_ref OR NEW.integration_ref<>r.integration_ref OR NEW.connector_version<>r.connector_version THEN
  RAISE EXCEPTION 'source receipt connector scope mismatch' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_source_receipt_validate ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipt_validate BEFORE INSERT ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_source_receipt();

CREATE OR REPLACE FUNCTION public.helixis_validate_import_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE latest RECORD; state TEXT; allowed BOOLEAN:=FALSE; receipt_import TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('import-event:'||NEW.tenant_id||':'||NEW.import_id,0));
 SELECT import_id INTO receipt_import FROM public.helixis_source_receipts
  WHERE tenant_id=NEW.tenant_id AND receipt_id=NEW.receipt_id;
 IF NOT FOUND OR receipt_import<>NEW.import_id THEN RAISE EXCEPTION 'import event receipt scope mismatch' USING ERRCODE='P0001'; END IF;
 SELECT sequence,event_id,event_type INTO latest FROM public.helixis_import_events
  WHERE tenant_id=NEW.tenant_id AND import_id=NEW.import_id ORDER BY sequence DESC LIMIT 1;
 IF latest.sequence IS NULL THEN
  IF NEW.sequence<>1 OR NEW.event_type<>'RECEIPT_RECORDED' OR NEW.previous_event_id IS NOT NULL THEN
   RAISE EXCEPTION 'invalid initial import event' USING ERRCODE='P0001'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.sequence<>latest.sequence+1 OR NEW.previous_event_id<>latest.event_id THEN
  RAISE EXCEPTION 'import event chain/version conflict' USING ERRCODE='P0001'; END IF;
 state:=CASE latest.event_type WHEN 'RECEIPT_RECORDED' THEN 'RECEIVED'
  WHEN 'TRANSPORT_VALIDATION_PASSED' THEN 'TRANSPORT_VALIDATED'
  WHEN 'TRANSPORT_VALIDATION_FAILED' THEN 'TRANSPORT_REJECTED'
  WHEN 'IDENTITY_QUARANTINED' THEN 'IDENTITY_QUARANTINED'
  WHEN 'IMPORT_COMMITTED' THEN 'IMPORTED' WHEN 'IMPORT_REJECTED' THEN 'REJECTED' END;
 allowed:=CASE state WHEN 'RECEIVED' THEN NEW.event_type IN
  ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  WHEN 'TRANSPORT_VALIDATED' THEN NEW.event_type IN ('IDENTITY_QUARANTINED','IMPORT_COMMITTED','IMPORT_REJECTED')
  ELSE FALSE END;
 IF NOT allowed THEN RAISE EXCEPTION 'import lifecycle transition is terminal or invalid' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_import_event_validate ON public.helixis_import_events;
CREATE TRIGGER helixis_import_event_validate BEFORE INSERT ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_import_event();
),
 PRIMARY KEY(tenant_id,receipt_id),
 UNIQUE(tenant_id,import_id),
 UNIQUE(tenant_id,integration_registration_id,idempotency_key),
 FOREIGN KEY(tenant_id,integration_registration_id)
  REFERENCES public.helixis_integration_registrations(tenant_id,registration_id),
 FOREIGN KEY(tenant_id,integration_registration_id,connection_authorization_id)
  REFERENCES public.helixis_institution_connection_authorizations(tenant_id,registration_id,authorization_id)
);
CREATE INDEX IF NOT EXISTS helixis_source_receipts_registration_received_idx
 ON public.helixis_source_receipts(tenant_id,integration_registration_id,received_at DESC);
CREATE INDEX IF NOT EXISTS helixis_source_receipts_source_record_idx
 ON public.helixis_source_receipts(tenant_id,source_system_ref,source_instance_ref,source_record_ref);

CREATE TABLE IF NOT EXISTS public.helixis_import_events (
 tenant_id TEXT NOT NULL, import_id TEXT NOT NULL, receipt_id TEXT NOT NULL,
 event_id TEXT NOT NULL CHECK(length(trim(event_id)) BETWEEN 1 AND 160),
 sequence INTEGER NOT NULL CHECK(sequence>=1),
 event_type TEXT NOT NULL CHECK(event_type IN ('RECEIPT_RECORDED','TRANSPORT_VALIDATION_PASSED',
  'TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_COMMITTED','IMPORT_REJECTED')),
 occurred_at TIMESTAMPTZ NOT NULL,
 idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 200),
 previous_event_id TEXT, reason_code TEXT, validation_report_ref TEXT,
 event_fingerprint TEXT NOT NULL CHECK(event_fingerprint ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(tenant_id,import_id,event_id), UNIQUE(tenant_id,import_id,sequence),
 UNIQUE(tenant_id,import_id,idempotency_key),
 FOREIGN KEY(tenant_id,receipt_id) REFERENCES public.helixis_source_receipts(tenant_id,receipt_id),
 FOREIGN KEY(tenant_id,import_id) REFERENCES public.helixis_source_receipts(tenant_id,import_id),
 CHECK((sequence=1 AND event_type='RECEIPT_RECORDED' AND previous_event_id IS NULL)
  OR (sequence>1 AND event_type<>'RECEIPT_RECORDED' AND previous_event_id IS NOT NULL)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  OR (reason_code IS NOT NULL AND length(trim(reason_code)) BETWEEN 1 AND 128)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED')
  OR (validation_report_ref IS NOT NULL AND length(trim(validation_report_ref)) BETWEEN 1 AND 512))
);
CREATE INDEX IF NOT EXISTS helixis_import_events_history_idx
 ON public.helixis_import_events(tenant_id,import_id,sequence);

DO $$
DECLARE t TEXT;
BEGIN
 FOREACH t IN ARRAY ARRAY['helixis_source_receipts','helixis_import_events'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_tenant_policy',t);
  EXECUTE format('CREATE POLICY %I ON public.%I USING (tenant_id=current_setting(''helixis.tenant_id'',true)) WITH CHECK (tenant_id=current_setting(''helixis.tenant_id'',true))',t||'_tenant_policy',t);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.helixis_reject_source_import_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN RAISE EXCEPTION 'source receipt and import history is append-only' USING ERRCODE='P0001'; END $$;
DROP TRIGGER IF EXISTS helixis_source_receipts_immutable ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipts_immutable BEFORE UPDATE OR DELETE ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();
DROP TRIGGER IF EXISTS helixis_import_events_immutable ON public.helixis_import_events;
CREATE TRIGGER helixis_import_events_immutable BEFORE UPDATE OR DELETE ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();

CREATE OR REPLACE FUNCTION public.helixis_validate_source_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE r RECORD; effective TIMESTAMPTZ; expiry TIMESTAMPTZ; auth_status TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('source-receipt:'||NEW.tenant_id||':'||NEW.integration_registration_id,0));
 SELECT publisher_ref,integration_ref,connector_version INTO r FROM public.helixis_integration_registrations
  WHERE tenant_id=NEW.tenant_id AND registration_id=NEW.integration_registration_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'source receipt registration not found' USING ERRCODE='P0001'; END IF;
 SELECT a.effective_at,a.expires_at,e.to_status INTO effective,expiry,auth_status
 FROM public.helixis_institution_connection_authorizations a
 JOIN LATERAL(SELECT to_status FROM public.helixis_institution_connection_authorization_events
  WHERE tenant_id=a.tenant_id AND authorization_id=a.authorization_id ORDER BY state_version DESC LIMIT 1)e ON TRUE
 WHERE a.tenant_id=NEW.tenant_id AND a.registration_id=NEW.integration_registration_id
  AND a.authorization_id=NEW.connection_authorization_id;
 IF NOT FOUND OR auth_status<>'AUTHORIZED' OR effective>NEW.received_at OR expiry<=NEW.received_at THEN
  RAISE EXCEPTION 'source receipt requires a current authorized institutional connection' USING ERRCODE='P0001';
 END IF;
 IF NEW.publisher_ref<>r.publisher_ref OR NEW.integration_ref<>r.integration_ref OR NEW.connector_version<>r.connector_version THEN
  RAISE EXCEPTION 'source receipt connector scope mismatch' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_source_receipt_validate ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipt_validate BEFORE INSERT ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_source_receipt();

CREATE OR REPLACE FUNCTION public.helixis_validate_import_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE latest RECORD; state TEXT; allowed BOOLEAN:=FALSE; receipt_import TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('import-event:'||NEW.tenant_id||':'||NEW.import_id,0));
 SELECT import_id INTO receipt_import FROM public.helixis_source_receipts
  WHERE tenant_id=NEW.tenant_id AND receipt_id=NEW.receipt_id;
 IF NOT FOUND OR receipt_import<>NEW.import_id THEN RAISE EXCEPTION 'import event receipt scope mismatch' USING ERRCODE='P0001'; END IF;
 SELECT sequence,event_id,event_type INTO latest FROM public.helixis_import_events
  WHERE tenant_id=NEW.tenant_id AND import_id=NEW.import_id ORDER BY sequence DESC LIMIT 1;
 IF latest.sequence IS NULL THEN
  IF NEW.sequence<>1 OR NEW.event_type<>'RECEIPT_RECORDED' OR NEW.previous_event_id IS NOT NULL THEN
   RAISE EXCEPTION 'invalid initial import event' USING ERRCODE='P0001'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.sequence<>latest.sequence+1 OR NEW.previous_event_id<>latest.event_id THEN
  RAISE EXCEPTION 'import event chain/version conflict' USING ERRCODE='P0001'; END IF;
 state:=CASE latest.event_type WHEN 'RECEIPT_RECORDED' THEN 'RECEIVED'
  WHEN 'TRANSPORT_VALIDATION_PASSED' THEN 'TRANSPORT_VALIDATED'
  WHEN 'TRANSPORT_VALIDATION_FAILED' THEN 'TRANSPORT_REJECTED'
  WHEN 'IDENTITY_QUARANTINED' THEN 'IDENTITY_QUARANTINED'
  WHEN 'IMPORT_COMMITTED' THEN 'IMPORTED' WHEN 'IMPORT_REJECTED' THEN 'REJECTED' END;
 allowed:=CASE state WHEN 'RECEIVED' THEN NEW.event_type IN
  ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  WHEN 'TRANSPORT_VALIDATED' THEN NEW.event_type IN ('IDENTITY_QUARANTINED','IMPORT_COMMITTED','IMPORT_REJECTED')
  ELSE FALSE END;
 IF NOT allowed THEN RAISE EXCEPTION 'import lifecycle transition is terminal or invalid' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_import_event_validate ON public.helixis_import_events;
CREATE TRIGGER helixis_import_event_validate BEFORE INSERT ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_import_event();
),
 PRIMARY KEY(tenant_id,import_id,event_id), UNIQUE(tenant_id,import_id,sequence),
 UNIQUE(tenant_id,import_id,idempotency_key),
 FOREIGN KEY(tenant_id,receipt_id) REFERENCES public.helixis_source_receipts(tenant_id,receipt_id),
 FOREIGN KEY(tenant_id,import_id) REFERENCES public.helixis_source_receipts(tenant_id,import_id),
 CHECK((sequence=1 AND event_type='RECEIPT_RECORDED' AND previous_event_id IS NULL)
  OR (sequence>1 AND event_type<>'RECEIPT_RECORDED' AND previous_event_id IS NOT NULL)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  OR (reason_code IS NOT NULL AND length(trim(reason_code)) BETWEEN 1 AND 128)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED')
  OR (validation_report_ref IS NOT NULL AND length(trim(validation_report_ref)) BETWEEN 1 AND 512))
);
CREATE INDEX IF NOT EXISTS helixis_import_events_history_idx
 ON public.helixis_import_events(tenant_id,import_id,sequence);

DO $$
DECLARE t TEXT;
BEGIN
 FOREACH t IN ARRAY ARRAY['helixis_source_receipts','helixis_import_events'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_tenant_policy',t);
  EXECUTE format('CREATE POLICY %I ON public.%I USING (tenant_id=current_setting(''helixis.tenant_id'',true)) WITH CHECK (tenant_id=current_setting(''helixis.tenant_id'',true))',t||'_tenant_policy',t);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.helixis_reject_source_import_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN RAISE EXCEPTION 'source receipt and import history is append-only' USING ERRCODE='P0001'; END $$;
DROP TRIGGER IF EXISTS helixis_source_receipts_immutable ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipts_immutable BEFORE UPDATE OR DELETE ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();
DROP TRIGGER IF EXISTS helixis_import_events_immutable ON public.helixis_import_events;
CREATE TRIGGER helixis_import_events_immutable BEFORE UPDATE OR DELETE ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();

CREATE OR REPLACE FUNCTION public.helixis_validate_source_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE r RECORD; effective TIMESTAMPTZ; expiry TIMESTAMPTZ; auth_status TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('source-receipt:'||NEW.tenant_id||':'||NEW.integration_registration_id,0));
 SELECT publisher_ref,integration_ref,connector_version INTO r FROM public.helixis_integration_registrations
  WHERE tenant_id=NEW.tenant_id AND registration_id=NEW.integration_registration_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'source receipt registration not found' USING ERRCODE='P0001'; END IF;
 SELECT a.effective_at,a.expires_at,e.to_status INTO effective,expiry,auth_status
 FROM public.helixis_institution_connection_authorizations a
 JOIN LATERAL(SELECT to_status FROM public.helixis_institution_connection_authorization_events
  WHERE tenant_id=a.tenant_id AND authorization_id=a.authorization_id ORDER BY state_version DESC LIMIT 1)e ON TRUE
 WHERE a.tenant_id=NEW.tenant_id AND a.registration_id=NEW.integration_registration_id
  AND a.authorization_id=NEW.connection_authorization_id;
 IF NOT FOUND OR auth_status<>'AUTHORIZED' OR effective>NEW.received_at OR expiry<=NEW.received_at THEN
  RAISE EXCEPTION 'source receipt requires a current authorized institutional connection' USING ERRCODE='P0001';
 END IF;
 IF NEW.publisher_ref<>r.publisher_ref OR NEW.integration_ref<>r.integration_ref OR NEW.connector_version<>r.connector_version THEN
  RAISE EXCEPTION 'source receipt connector scope mismatch' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_source_receipt_validate ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipt_validate BEFORE INSERT ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_source_receipt();

CREATE OR REPLACE FUNCTION public.helixis_validate_import_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE latest RECORD; state TEXT; allowed BOOLEAN:=FALSE; receipt_import TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('import-event:'||NEW.tenant_id||':'||NEW.import_id,0));
 SELECT import_id INTO receipt_import FROM public.helixis_source_receipts
  WHERE tenant_id=NEW.tenant_id AND receipt_id=NEW.receipt_id;
 IF NOT FOUND OR receipt_import<>NEW.import_id THEN RAISE EXCEPTION 'import event receipt scope mismatch' USING ERRCODE='P0001'; END IF;
 SELECT sequence,event_id,event_type INTO latest FROM public.helixis_import_events
  WHERE tenant_id=NEW.tenant_id AND import_id=NEW.import_id ORDER BY sequence DESC LIMIT 1;
 IF latest.sequence IS NULL THEN
  IF NEW.sequence<>1 OR NEW.event_type<>'RECEIPT_RECORDED' OR NEW.previous_event_id IS NOT NULL THEN
   RAISE EXCEPTION 'invalid initial import event' USING ERRCODE='P0001'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.sequence<>latest.sequence+1 OR NEW.previous_event_id<>latest.event_id THEN
  RAISE EXCEPTION 'import event chain/version conflict' USING ERRCODE='P0001'; END IF;
 state:=CASE latest.event_type WHEN 'RECEIPT_RECORDED' THEN 'RECEIVED'
  WHEN 'TRANSPORT_VALIDATION_PASSED' THEN 'TRANSPORT_VALIDATED'
  WHEN 'TRANSPORT_VALIDATION_FAILED' THEN 'TRANSPORT_REJECTED'
  WHEN 'IDENTITY_QUARANTINED' THEN 'IDENTITY_QUARANTINED'
  WHEN 'IMPORT_COMMITTED' THEN 'IMPORTED' WHEN 'IMPORT_REJECTED' THEN 'REJECTED' END;
 allowed:=CASE state WHEN 'RECEIVED' THEN NEW.event_type IN
  ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  WHEN 'TRANSPORT_VALIDATED' THEN NEW.event_type IN ('IDENTITY_QUARANTINED','IMPORT_COMMITTED','IMPORT_REJECTED')
  ELSE FALSE END;
 IF NOT allowed THEN RAISE EXCEPTION 'import lifecycle transition is terminal or invalid' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_import_event_validate ON public.helixis_import_events;
CREATE TRIGGER helixis_import_event_validate BEFORE INSERT ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_import_event();
),
 PRIMARY KEY(tenant_id,receipt_id),
 UNIQUE(tenant_id,import_id),
 UNIQUE(tenant_id,integration_registration_id,idempotency_key),
 FOREIGN KEY(tenant_id,integration_registration_id)
  REFERENCES public.helixis_integration_registrations(tenant_id,registration_id),
 FOREIGN KEY(tenant_id,integration_registration_id,connection_authorization_id)
  REFERENCES public.helixis_institution_connection_authorizations(tenant_id,registration_id,authorization_id)
);
CREATE INDEX IF NOT EXISTS helixis_source_receipts_registration_received_idx
 ON public.helixis_source_receipts(tenant_id,integration_registration_id,received_at DESC);
CREATE INDEX IF NOT EXISTS helixis_source_receipts_source_record_idx
 ON public.helixis_source_receipts(tenant_id,source_system_ref,source_instance_ref,source_record_ref);

CREATE TABLE IF NOT EXISTS public.helixis_import_events (
 tenant_id TEXT NOT NULL, import_id TEXT NOT NULL, receipt_id TEXT NOT NULL,
 event_id TEXT NOT NULL CHECK(length(trim(event_id)) BETWEEN 1 AND 160),
 sequence INTEGER NOT NULL CHECK(sequence>=1),
 event_type TEXT NOT NULL CHECK(event_type IN ('RECEIPT_RECORDED','TRANSPORT_VALIDATION_PASSED',
  'TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_COMMITTED','IMPORT_REJECTED')),
 occurred_at TIMESTAMPTZ NOT NULL,
 idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 200),
 previous_event_id TEXT, reason_code TEXT, validation_report_ref TEXT,
 event_fingerprint TEXT NOT NULL CHECK(event_fingerprint ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(tenant_id,import_id,event_id), UNIQUE(tenant_id,import_id,sequence),
 UNIQUE(tenant_id,import_id,idempotency_key),
 FOREIGN KEY(tenant_id,receipt_id) REFERENCES public.helixis_source_receipts(tenant_id,receipt_id),
 FOREIGN KEY(tenant_id,import_id) REFERENCES public.helixis_source_receipts(tenant_id,import_id),
 CHECK((sequence=1 AND event_type='RECEIPT_RECORDED' AND previous_event_id IS NULL)
  OR (sequence>1 AND event_type<>'RECEIPT_RECORDED' AND previous_event_id IS NOT NULL)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  OR (reason_code IS NOT NULL AND length(trim(reason_code)) BETWEEN 1 AND 128)),
 CHECK(event_type NOT IN ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED')
  OR (validation_report_ref IS NOT NULL AND length(trim(validation_report_ref)) BETWEEN 1 AND 512))
);
CREATE INDEX IF NOT EXISTS helixis_import_events_history_idx
 ON public.helixis_import_events(tenant_id,import_id,sequence);

DO $$
DECLARE t TEXT;
BEGIN
 FOREACH t IN ARRAY ARRAY['helixis_source_receipts','helixis_import_events'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_tenant_policy',t);
  EXECUTE format('CREATE POLICY %I ON public.%I USING (tenant_id=current_setting(''helixis.tenant_id'',true)) WITH CHECK (tenant_id=current_setting(''helixis.tenant_id'',true))',t||'_tenant_policy',t);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.helixis_reject_source_import_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN RAISE EXCEPTION 'source receipt and import history is append-only' USING ERRCODE='P0001'; END $$;
DROP TRIGGER IF EXISTS helixis_source_receipts_immutable ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipts_immutable BEFORE UPDATE OR DELETE ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();
DROP TRIGGER IF EXISTS helixis_import_events_immutable ON public.helixis_import_events;
CREATE TRIGGER helixis_import_events_immutable BEFORE UPDATE OR DELETE ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_reject_source_import_mutation();

CREATE OR REPLACE FUNCTION public.helixis_validate_source_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE r RECORD; effective TIMESTAMPTZ; expiry TIMESTAMPTZ; auth_status TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('source-receipt:'||NEW.tenant_id||':'||NEW.integration_registration_id,0));
 SELECT publisher_ref,integration_ref,connector_version INTO r FROM public.helixis_integration_registrations
  WHERE tenant_id=NEW.tenant_id AND registration_id=NEW.integration_registration_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'source receipt registration not found' USING ERRCODE='P0001'; END IF;
 SELECT a.effective_at,a.expires_at,e.to_status INTO effective,expiry,auth_status
 FROM public.helixis_institution_connection_authorizations a
 JOIN LATERAL(SELECT to_status FROM public.helixis_institution_connection_authorization_events
  WHERE tenant_id=a.tenant_id AND authorization_id=a.authorization_id ORDER BY state_version DESC LIMIT 1)e ON TRUE
 WHERE a.tenant_id=NEW.tenant_id AND a.registration_id=NEW.integration_registration_id
  AND a.authorization_id=NEW.connection_authorization_id;
 IF NOT FOUND OR auth_status<>'AUTHORIZED' OR effective>NEW.received_at OR expiry<=NEW.received_at THEN
  RAISE EXCEPTION 'source receipt requires a current authorized institutional connection' USING ERRCODE='P0001';
 END IF;
 IF NEW.publisher_ref<>r.publisher_ref OR NEW.integration_ref<>r.integration_ref OR NEW.connector_version<>r.connector_version THEN
  RAISE EXCEPTION 'source receipt connector scope mismatch' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_source_receipt_validate ON public.helixis_source_receipts;
CREATE TRIGGER helixis_source_receipt_validate BEFORE INSERT ON public.helixis_source_receipts
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_source_receipt();

CREATE OR REPLACE FUNCTION public.helixis_validate_import_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE latest RECORD; state TEXT; allowed BOOLEAN:=FALSE; receipt_import TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('import-event:'||NEW.tenant_id||':'||NEW.import_id,0));
 SELECT import_id INTO receipt_import FROM public.helixis_source_receipts
  WHERE tenant_id=NEW.tenant_id AND receipt_id=NEW.receipt_id;
 IF NOT FOUND OR receipt_import<>NEW.import_id THEN RAISE EXCEPTION 'import event receipt scope mismatch' USING ERRCODE='P0001'; END IF;
 SELECT sequence,event_id,event_type INTO latest FROM public.helixis_import_events
  WHERE tenant_id=NEW.tenant_id AND import_id=NEW.import_id ORDER BY sequence DESC LIMIT 1;
 IF latest.sequence IS NULL THEN
  IF NEW.sequence<>1 OR NEW.event_type<>'RECEIPT_RECORDED' OR NEW.previous_event_id IS NOT NULL THEN
   RAISE EXCEPTION 'invalid initial import event' USING ERRCODE='P0001'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.sequence<>latest.sequence+1 OR NEW.previous_event_id<>latest.event_id THEN
  RAISE EXCEPTION 'import event chain/version conflict' USING ERRCODE='P0001'; END IF;
 state:=CASE latest.event_type WHEN 'RECEIPT_RECORDED' THEN 'RECEIVED'
  WHEN 'TRANSPORT_VALIDATION_PASSED' THEN 'TRANSPORT_VALIDATED'
  WHEN 'TRANSPORT_VALIDATION_FAILED' THEN 'TRANSPORT_REJECTED'
  WHEN 'IDENTITY_QUARANTINED' THEN 'IDENTITY_QUARANTINED'
  WHEN 'IMPORT_COMMITTED' THEN 'IMPORTED' WHEN 'IMPORT_REJECTED' THEN 'REJECTED' END;
 allowed:=CASE state WHEN 'RECEIVED' THEN NEW.event_type IN
  ('TRANSPORT_VALIDATION_PASSED','TRANSPORT_VALIDATION_FAILED','IDENTITY_QUARANTINED','IMPORT_REJECTED')
  WHEN 'TRANSPORT_VALIDATED' THEN NEW.event_type IN ('IDENTITY_QUARANTINED','IMPORT_COMMITTED','IMPORT_REJECTED')
  ELSE FALSE END;
 IF NOT allowed THEN RAISE EXCEPTION 'import lifecycle transition is terminal or invalid' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS helixis_import_event_validate ON public.helixis_import_events;
CREATE TRIGGER helixis_import_event_validate BEFORE INSERT ON public.helixis_import_events
 FOR EACH ROW EXECUTE FUNCTION public.helixis_validate_import_event();
