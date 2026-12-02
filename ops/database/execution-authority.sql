-- Run as independent authority owner in a dedicated database, never Agent/Auth DB.
-- The application role must receive only EXECUTE on consume, not table writes,
-- ownership, schema CREATE, or restore rights. Provision fixed installation IDs
-- separately. Do not expose this trusted service function directly to agents.
BEGIN;
CREATE SCHEMA execution_authority;
REVOKE ALL ON SCHEMA execution_authority FROM PUBLIC;
CREATE TABLE execution_authority.installations (
    installation_id uuid PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE execution_authority.consumed (
    installation_id uuid NOT NULL REFERENCES execution_authority.installations(installation_id),
    execution_id uuid NOT NULL,
    PRIMARY KEY (installation_id, execution_id)
);
REVOKE ALL ON ALL TABLES IN SCHEMA execution_authority FROM PUBLIC;
CREATE FUNCTION execution_authority.consume(p_installation uuid,p_execution uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, execution_authority AS $$
DECLARE inserted integer;
BEGIN
    IF p_installation IS NULL OR p_execution IS NULL OR
       p_installation='00000000-0000-0000-0000-000000000000'::uuid OR
       p_execution='00000000-0000-0000-0000-000000000000'::uuid THEN
        RAISE EXCEPTION 'Invalid execution reservation';
    END IF;
    PERFORM 1 FROM execution_authority.installations
        WHERE installation_id=p_installation AND enabled FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Installation unavailable'; END IF;
    INSERT INTO execution_authority.consumed(installation_id,execution_id)
        VALUES(p_installation,p_execution) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    RETURN inserted=1;
END;
$$;
REVOKE ALL ON FUNCTION execution_authority.consume(uuid,uuid) FROM PUBLIC;
COMMIT;
-- Grant USAGE on schema and EXECUTE on function to a separately created trusted
-- service role only. That service must bind the installation to authenticated
-- identity and authorize the exact operation before calling consume.
