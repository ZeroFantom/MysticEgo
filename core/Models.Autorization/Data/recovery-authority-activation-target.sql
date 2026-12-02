-- Independent authority only, after activation-handoff migration.
-- Bind the acknowledged handoff to a separately provisioned PostgreSQL LOGIN.
-- This is credential-level admission evidence, not physical machine attestation.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.activation_target(
    realm text NOT NULL REFERENCES recovery_authority.realm_state(realm),
    target_id uuid NOT NULL CHECK(target_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    login_oid oid NOT NULL UNIQUE,
    login_name name NOT NULL UNIQUE,
    PRIMARY KEY(realm,target_id));
REVOKE ALL ON recovery_authority.activation_target FROM PUBLIC;
ALTER TABLE recovery_authority.activation_handoff
    ADD COLUMN target_login_oid oid NULL,
    ADD COLUMN target_acknowledged_at timestamptz NULL;

-- The target must have only the acknowledgement capability in this authority
-- schema. Direct grants can change independently of pg_auth_members.
CREATE FUNCTION recovery_authority.is_dedicated_activation_target(p_login oid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT EXISTS(
        SELECT 1 FROM pg_catalog.pg_roles r WHERE r.oid=p_login AND r.rolcanlogin
          AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolcreatedb
          AND NOT r.rolreplication AND NOT r.rolbypassrls)
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=p_login)
      AND pg_catalog.has_schema_privilege(p_login,'recovery_authority','USAGE')
      AND NOT pg_catalog.has_schema_privilege(p_login,'recovery_authority','CREATE')
      AND pg_catalog.has_function_privilege(p_login,
          pg_catalog.to_regprocedure('recovery_authority.acknowledge_activation_target(text,bigint,uuid,uuid,uuid,text)'),'EXECUTE')
      AND NOT EXISTS(
        SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='recovery_authority'
          AND p.oid IS DISTINCT FROM pg_catalog.to_regprocedure('recovery_authority.acknowledge_activation_target(text,bigint,uuid,uuid,uuid,text)')::oid
          AND pg_catalog.has_function_privilege(p_login,p.oid,'EXECUTE'))
      AND NOT EXISTS(
        SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='recovery_authority' AND c.relkind IN ('r','p','v','m','f')
          AND (pg_catalog.has_table_privilege(p_login,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            OR pg_catalog.has_any_column_privilege(p_login,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')));
$$;
REVOKE ALL ON FUNCTION recovery_authority.is_dedicated_activation_target(oid) FROM PUBLIC;

-- Only independent owner may register an explicitly provisioned dedicated login.
-- No automatic registration, replacement or role creation by coordinator/runtime.
CREATE FUNCTION recovery_authority.register_activation_target(p_realm text,p_target uuid,p_login name)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE role_id oid;
BEGIN
    IF p_target IS NULL OR p_target='00000000-0000-0000-0000-000000000000'::uuid OR p_login IS NULL THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
        THEN RETURN false; END IF;
    SELECT oid INTO role_id FROM pg_catalog.pg_roles WHERE rolname=p_login AND rolcanlogin
        AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls;
    IF NOT FOUND THEN RETURN false; END IF;
    -- Reject mixed privileges, including direct grants without membership.
    IF recovery_authority.is_dedicated_activation_target(role_id) IS DISTINCT FROM true THEN RETURN false; END IF;
    INSERT INTO recovery_authority.activation_target(realm,target_id,login_oid,login_name)
      VALUES(p_realm,p_target,role_id,p_login) ON CONFLICT DO NOTHING;
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.register_activation_target(text,uuid,name) FROM PUBLIC;

CREATE OR REPLACE FUNCTION recovery_authority.reserve_activation_handoff(
    p_realm text,p_generation bigint,p_envelope text,p_challenge text,p_candidate text,
    p_target uuid,p_review uuid,p_handoff uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE bound_role oid;
BEGIN
    IF p_handoff IS NULL OR p_handoff='00000000-0000-0000-0000-000000000000'::uuid
       OR p_generation IS NULL OR p_generation>=9223372036854775807 THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation=p_generation
        AND envelope_sha256=p_envelope FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.activation_review
        WHERE realm=p_realm AND generation=p_generation AND envelope_sha256=p_envelope AND challenge=p_challenge
          AND candidate_sha256=p_candidate AND target_id=p_target AND review_id=p_review
          AND claimed_at IS NOT NULL AND expires_at>clock_timestamp())
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND review_generation=p_generation)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE handoff_id=p_handoff)
       THEN RETURN false; END IF;
    SELECT t.login_oid INTO bound_role FROM recovery_authority.activation_target t
      JOIN pg_catalog.pg_roles r ON r.oid=t.login_oid AND r.rolname=t.login_name
      WHERE t.realm=p_realm AND t.target_id=p_target AND r.rolcanlogin
        AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication AND NOT r.rolbypassrls;
    IF NOT FOUND OR recovery_authority.is_dedicated_activation_target(bound_role) IS DISTINCT FROM true THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
      VALUES(p_realm,p_handoff) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO recovery_authority.activation_handoff(realm,review_generation,handoff_id,target_login_oid)
      VALUES(p_realm,p_generation,p_handoff,bound_role);
    -- Burn the reviewed generation before granting the durable reservation.
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.reserve_activation_handoff(text,bigint,text,text,text,uuid,uuid,uuid) FROM PUBLIC;


-- The login is captured at reservation, not supplied by the coordinator at acknowledgement.
-- Existing reservations without the target binding cannot be acknowledged and require
-- explicit owner investigation/abandonment. No auto-unlock.
CREATE FUNCTION recovery_authority.acknowledge_activation_target(
    p_realm text,p_generation bigint,p_target uuid,p_review uuid,p_handoff uuid,p_candidate text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE caller oid;
BEGIN
    SELECT oid INTO caller FROM pg_catalog.pg_roles WHERE rolname=session_user AND rolcanlogin
        AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls;
    IF NOT FOUND THEN RETURN false; END IF;
    IF p_generation IS NULL OR p_generation<=0 OR p_generation>=9223372036854775807 THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm
      AND generation=p_generation+1 AND envelope_sha256 IS NULL FOR UPDATE;
    IF NOT FOUND OR recovery_authority.is_dedicated_activation_target(caller) IS DISTINCT FROM true THEN RETURN false; END IF;
    UPDATE recovery_authority.activation_handoff h SET target_acknowledged_at=clock_timestamp()
      FROM recovery_authority.activation_review a,recovery_authority.activation_target t
      WHERE h.realm=p_realm AND h.review_generation=p_generation AND h.handoff_id=p_handoff
        AND h.abandoned_at IS NULL AND h.target_acknowledged_at IS NULL AND h.target_login_oid=caller
        AND a.realm=h.realm AND a.generation=h.review_generation AND a.target_id=p_target
        AND a.review_id=p_review AND a.candidate_sha256=p_candidate AND a.expires_at>clock_timestamp()
        AND t.realm=h.realm AND t.target_id=a.target_id AND t.login_oid=caller AND t.login_name=session_user
        AND EXISTS(SELECT 1 FROM recovery_authority.pending_mutation p
                   WHERE p.realm=h.realm AND p.operation_id=h.handoff_id AND NOT p.completed);
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.acknowledge_activation_target(text,bigint,uuid,uuid,uuid,text) FROM PUBLIC;
COMMIT;
-- Grant USAGE on recovery_authority and EXECUTE on acknowledge_activation_target
-- directly to the intended restricted LOGIN, not to Auth or coordinator roles.
-- No startup lease, quarantine removal or writer admission is granted.
