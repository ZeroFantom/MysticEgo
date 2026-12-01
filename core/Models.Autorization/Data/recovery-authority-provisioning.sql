-- Reference provisioning contract for a dedicated recovery authority database.
-- Run only as trusted administrator after creating the four named NOLOGIN capability roles,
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
CREATE TABLE recovery_authority.pending_mutation(
    realm text NOT NULL REFERENCES recovery_authority.realm_state(realm),
    operation_id uuid NOT NULL CHECK(operation_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    PRIMARY KEY(realm,operation_id),
    completed boolean NOT NULL DEFAULT false);
REVOKE ALL ON recovery_authority.pending_mutation FROM PUBLIC;
-- Keep completed IDs as replay tombstones. Retention requires a separately reviewed policy.
CREATE FUNCTION recovery_authority.begin_mutation(p_realm text,p_operation uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
BEGIN
    IF p_operation IS NULL OR p_operation='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
        VALUES(p_realm,p_operation) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL
        WHERE realm=p_realm;
    RETURN true;
END
$$;
CREATE FUNCTION recovery_authority.complete_mutation(p_realm text,p_operation uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
        WHERE realm=p_realm AND operation_id=p_operation AND NOT completed;
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION recovery_authority.complete_mutation(text,uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA recovery_authority TO mystic_recovery_mutator;
GRANT EXECUTE ON FUNCTION recovery_authority.begin_mutation(text,uuid),recovery_authority.complete_mutation(text,uuid)
    TO mystic_recovery_mutator;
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
    -- Lock the same realm row BEFORE checking outstanding mutations.
    -- Separate statements under READ COMMITTED observe a concurrent committed begin.
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation=p_expected FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF p_digest IS NOT NULL AND EXISTS(
        SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
        THEN RETURN false; END IF;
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
-- Separate capability: reader may attest; only the trusted recovery coordinator
-- may consume evidence. No Auth runtime or backup publisher grant.
CREATE TABLE recovery_authority.consumed_challenge(
    realm text NOT NULL REFERENCES recovery_authority.realm_state(realm),
    challenge text NOT NULL CHECK(challenge ~ '^[0-9A-F]{64} provisions realm rows once. Neither runtime capability can INSERT/DELETE/UPDATE rows directly.
),
    generation bigint NOT NULL,
    PRIMARY KEY(realm,challenge));
REVOKE ALL ON recovery_authority.consumed_challenge FROM PUBLIC;
CREATE FUNCTION recovery_authority.consume_challenge(p_realm text,p_generation bigint,p_digest text,p_challenge text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $
BEGIN
    IF p_challenge IS NULL OR p_challenge !~ '^[0-9A-F]{64} provisions realm rows once. Neither runtime capability can INSERT/DELETE/UPDATE rows directly.
 OR p_digest IS NULL THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state
      WHERE realm=p_realm AND generation=p_generation AND envelope_sha256=p_digest FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO recovery_authority.consumed_challenge(realm,challenge,generation)
      VALUES(p_realm,p_challenge,p_generation) ON CONFLICT DO NOTHING;
    RETURN FOUND;
END
$;
REVOKE ALL ON FUNCTION recovery_authority.consume_challenge(text,bigint,text,text) FROM PUBLIC;
-- Explicitly grant EXECUTE to a separately provisioned recovery coordinator LOGIN.
COMMIT;
-- A separate administrator provisions realm rows once. Neither runtime capability can INSERT/DELETE/UPDATE rows directly.
