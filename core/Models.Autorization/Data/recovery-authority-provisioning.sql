-- Reference provisioning contract for a dedicated recovery authority database.
-- Run only as trusted administrator after creating the three named NOLOGIN capability roles,
-- revoking PUBLIC database CONNECT, and granting CONNECT to the intended LOGIN principals.
-- Do not run against Auth DB, do not reset existing generations, do not grant role memberships to Auth.
BEGIN;
CREATE SCHEMA recovery_authority AUTHORIZATION mystic_recovery_owner;
SET LOCAL ROLE mystic_recovery_owner;
REVOKE ALL ON SCHEMA recovery_authority FROM PUBLIC;
CREATE TABLE recovery_authority.realm_state(
    realm text PRIMARY KEY CHECK(realm ~ '^[A-Za-z0-9_.-]{1,128}$'),
    generation bigint NOT NULL CHECK(generation>=0),
    envelope_sha256 text NULL CHECK(envelope_sha256 ~ '^[0-9A-F]{64}$'),
    CHECK(generation>0 OR envelope_sha256 IS NULL));
REVOKE ALL ON recovery_authority.realm_state FROM PUBLIC;
CREATE FUNCTION recovery_authority.advance_generation(p_realm text,p_expected bigint,p_digest text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
BEGIN
    IF p_expected IS NULL OR p_expected<0 OR p_expected=9223372036854775807 OR
       p_realm IS NULL OR p_realm !~ '^[A-Za-z0-9_.-]{1,128}$' OR
       (p_digest IS NOT NULL AND p_digest !~ '^[0-9A-F]{64}$') THEN
        RETURN false;
    END IF;
    UPDATE recovery_authority.realm_state
       SET generation=generation+1,envelope_sha256=p_digest
       WHERE realm=p_realm AND generation=p_expected;
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.advance_generation(text,bigint,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA recovery_authority TO mystic_recovery_reader,mystic_recovery_publisher;
GRANT SELECT ON recovery_authority.realm_state TO mystic_recovery_reader;
GRANT EXECUTE ON FUNCTION recovery_authority.advance_generation(text,bigint,text) TO mystic_recovery_publisher;
COMMIT;
-- A separate administrator provisions realm rows once. Neither runtime capability can INSERT/DELETE/UPDATE rows directly.
