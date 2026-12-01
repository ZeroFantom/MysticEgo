-- Additive bound-dispatch migration; stop all parent/agent writers before applying.
-- Existing ID-only dispatch rows remain tombstones and cannot be consumed.
BEGIN;
ALTER TABLE execution_authority.dispatches ADD COLUMN request_digest text NULL
    CHECK(request_digest ~ '^[0-9A-F]{64}$');
-- Remove obsolete entry points and their grants, including explicitly granted legacy consume.
DROP FUNCTION execution_authority.register_dispatch(uuid,uuid);
DROP FUNCTION execution_authority.consume_dispatch(uuid,uuid);
DROP FUNCTION execution_authority.consume(uuid,uuid);

CREATE FUNCTION execution_authority.register_bound_dispatch(p_installation uuid,p_execution uuid,p_digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE inserted integer;
BEGIN
    IF p_execution IS NULL OR p_execution='00000000-0000-0000-0000-000000000000'::uuid OR
       p_digest IS NULL OR p_digest !~ '^[0-9A-F]{64}$' THEN RAISE EXCEPTION 'Invalid dispatch' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM execution_authority.installations i JOIN execution_authority.dispatchers d USING(installation_id)
      WHERE i.installation_id=p_installation AND i.enabled AND i.cutover_complete AND d.dispatcher_role=session_user FOR SHARE OF i,d;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch denied' USING ERRCODE='42501'; END IF;
    IF EXISTS(SELECT 1 FROM execution_authority.consumed WHERE installation_id=p_installation AND execution_id=p_execution) THEN RETURN false; END IF;
    INSERT INTO execution_authority.dispatches(installation_id,execution_id,dispatcher_role,expires_at,request_digest)
      VALUES(p_installation,p_execution,session_user,clock_timestamp()+interval '60 seconds',p_digest)
      ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    RETURN inserted=1;
END $$;
CREATE FUNCTION execution_authority.consume_bound_dispatch(p_installation uuid,p_execution uuid,p_digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE expiry timestamptz; inserted integer;
BEGIN
    IF p_digest IS NULL OR p_digest !~ '^[0-9A-F]{64}$' THEN RAISE EXCEPTION 'Invalid digest' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM execution_authority.installations i JOIN execution_authority.dispatchers d USING(installation_id)
      WHERE i.installation_id=p_installation AND i.enabled AND i.cutover_complete AND d.dispatcher_role=session_user FOR SHARE OF i,d;
    IF NOT FOUND THEN RAISE EXCEPTION 'Installation denied' USING ERRCODE='42501'; END IF;
    SELECT expires_at INTO expiry FROM execution_authority.dispatches
      WHERE installation_id=p_installation AND execution_id=p_execution AND dispatcher_role=session_user AND request_digest=p_digest FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch mismatch' USING ERRCODE='42501'; END IF;
    IF EXISTS(SELECT 1 FROM execution_authority.consumed WHERE installation_id=p_installation AND execution_id=p_execution) THEN RETURN false; END IF;
    IF expiry<=clock_timestamp() THEN RAISE EXCEPTION 'Expired dispatch' USING ERRCODE='42501'; END IF;
    INSERT INTO execution_authority.consumed(installation_id,execution_id) VALUES(p_installation,p_execution) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    RETURN inserted=1;
END $$;
-- Cancellation cannot admit execution. It permanently consumes a known dispatch,
-- including an expired one; idempotent for a previously consumed matching dispatch.
CREATE FUNCTION execution_authority.cancel_bound_dispatch(p_installation uuid,p_execution uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM execution_authority.installations i JOIN execution_authority.dispatchers d USING(installation_id)
      WHERE i.installation_id=p_installation AND i.enabled AND i.cutover_complete AND d.dispatcher_role=session_user FOR SHARE OF i,d;
    IF NOT FOUND THEN RAISE EXCEPTION 'Installation denied' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM execution_authority.dispatches WHERE installation_id=p_installation AND execution_id=p_execution
      AND dispatcher_role=session_user AND request_digest IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown dispatch' USING ERRCODE='42501'; END IF;
    INSERT INTO execution_authority.consumed(installation_id,execution_id) VALUES(p_installation,p_execution) ON CONFLICT DO NOTHING;
    RETURN true;
END $$;
REVOKE ALL ON FUNCTION execution_authority.register_bound_dispatch(uuid,uuid,text),execution_authority.consume_bound_dispatch(uuid,uuid,text),execution_authority.cancel_bound_dispatch(uuid,uuid) FROM PUBLIC;
COMMIT;
-- Owner grants exact three functions to each verified dispatcher LOGIN only.
-- Preserve old dispatches/consumed IDs; no old binary may use this authority after migration.
