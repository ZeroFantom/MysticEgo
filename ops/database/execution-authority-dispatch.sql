-- Apply once to the separately administered independent authority database after execution-authority.sql.
-- Each trusted Global/Local dispatcher gets its own PostgreSQL LOGIN role, bound to allowed installations.
-- Grant only USAGE + EXECUTE on register_dispatch/consume_dispatch, never on legacy consume or tables.
BEGIN;
ALTER TABLE execution_authority.installations ADD COLUMN cutover_complete boolean NOT NULL DEFAULT false;
CREATE TABLE execution_authority.dispatchers (
    installation_id uuid NOT NULL REFERENCES execution_authority.installations(installation_id),
    dispatcher_role name NOT NULL,
    PRIMARY KEY (installation_id, dispatcher_role)
);
CREATE TABLE execution_authority.dispatches (
    installation_id uuid NOT NULL REFERENCES execution_authority.installations(installation_id),
    execution_id uuid NOT NULL,
    dispatcher_role name NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (installation_id, execution_id)
);
REVOKE ALL ON execution_authority.dispatchers,execution_authority.dispatches FROM PUBLIC;
CREATE FUNCTION execution_authority.register_dispatch(p_installation uuid,p_execution uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,execution_authority AS $$
DECLARE inserted integer;
BEGIN
    IF p_execution IS NULL OR p_execution='00000000-0000-0000-0000-000000000000'::uuid THEN
        RAISE EXCEPTION 'Invalid execution' USING ERRCODE='42501';
    END IF;
    PERFORM 1 FROM execution_authority.installations i
        JOIN execution_authority.dispatchers d USING(installation_id)
        WHERE i.installation_id=p_installation AND i.enabled AND i.cutover_complete AND d.dispatcher_role=session_user
        FOR SHARE OF i,d;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch denied' USING ERRCODE='42501'; END IF;
    IF EXISTS(SELECT 1 FROM execution_authority.consumed WHERE installation_id=p_installation AND execution_id=p_execution) THEN
        RETURN false;
    END IF;
    INSERT INTO execution_authority.dispatches(installation_id,execution_id,dispatcher_role,expires_at)
        VALUES(p_installation,p_execution,session_user,clock_timestamp()+interval '60 seconds')
        ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    RETURN inserted=1;
END;
$$;
CREATE FUNCTION execution_authority.consume_dispatch(p_installation uuid,p_execution uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,execution_authority AS $$
DECLARE expiry timestamptz; inserted integer;
BEGIN
    PERFORM 1 FROM execution_authority.installations i
        JOIN execution_authority.dispatchers d USING(installation_id)
        WHERE i.installation_id=p_installation AND i.enabled AND i.cutover_complete AND d.dispatcher_role=session_user
        FOR SHARE OF i,d;
    IF NOT FOUND THEN RAISE EXCEPTION 'Installation denied' USING ERRCODE='42501'; END IF;
    SELECT expires_at INTO expiry FROM execution_authority.dispatches
        WHERE installation_id=p_installation AND execution_id=p_execution AND dispatcher_role=session_user
        FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown dispatch' USING ERRCODE='42501'; END IF;
    IF EXISTS(SELECT 1 FROM execution_authority.consumed WHERE installation_id=p_installation AND execution_id=p_execution) THEN
        RETURN false;
    END IF;
    IF expiry<=clock_timestamp() THEN RAISE EXCEPTION 'Expired dispatch' USING ERRCODE='42501'; END IF;
    INSERT INTO execution_authority.consumed(installation_id,execution_id)
        VALUES(p_installation,p_execution) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    RETURN inserted=1;
END;
$$;
-- Offline owner-only import; never grant to runtime roles.
CREATE FUNCTION execution_authority.import_legacy_reservations(p_installation uuid,p_ids uuid[])
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,execution_authority AS $$
DECLARE inserted bigint;
BEGIN
    PERFORM 1 FROM execution_authority.installations
        WHERE installation_id=p_installation AND NOT enabled AND NOT cutover_complete FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Installation must be fenced for import' USING ERRCODE='42501'; END IF;
    IF p_ids IS NULL OR cardinality(p_ids)>10000 OR EXISTS(
        SELECT 1 FROM unnest(p_ids) AS u(id) WHERE id IS NULL OR id='00000000-0000-0000-0000-000000000000'::uuid)
    THEN RAISE EXCEPTION 'Invalid migration batch'; END IF;
    INSERT INTO execution_authority.consumed(installation_id,execution_id)
        SELECT p_installation,id FROM unnest(p_ids) AS u(id) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    RETURN inserted;
END;
$$;
REVOKE ALL ON FUNCTION execution_authority.import_legacy_reservations(uuid,uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION execution_authority.register_dispatch(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION execution_authority.consume_dispatch(uuid,uuid) FROM PUBLIC;
COMMIT;
-- Never delete dispatch or consumed records merely because expires_at elapsed.
-- Retire legacy consume grants before activating this path; preserve existing consumed IDs.
