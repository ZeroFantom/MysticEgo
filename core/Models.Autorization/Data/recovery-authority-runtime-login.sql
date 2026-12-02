-- Additive independent Authority migration after exclusive-runtime.
-- Retire a runtime LOGIN permanently in the authority ledger. Not storage or host fencing.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.runtime_login_binding(
    realm text NOT NULL REFERENCES recovery_authority.exclusive_runtime_realm(realm),
    login_oid oid NOT NULL UNIQUE,
    login_name name NOT NULL UNIQUE,
    bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    retired_at timestamptz NULL,
    PRIMARY KEY(realm,login_oid));
CREATE UNIQUE INDEX runtime_login_one_active ON recovery_authority.runtime_login_binding(realm)
    WHERE retired_at IS NULL;
REVOKE ALL ON recovery_authority.runtime_login_binding FROM PUBLIC;

-- Dedicated pre-provisioned LOGIN with exactly the direct mutation membership.
-- Administration of roles and direct grants remains trusted.
CREATE FUNCTION recovery_authority.is_runtime_login(p_login oid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT EXISTS(
        SELECT 1 FROM pg_catalog.pg_roles r,pg_catalog.pg_roles m
        WHERE r.oid=p_login AND r.rolcanlogin AND NOT r.rolsuper
          AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication AND NOT r.rolbypassrls
          AND m.rolname='mystic_recovery_mutator' AND NOT m.rolcanlogin
          AND pg_catalog.pg_has_role(r.oid,m.oid,'USAGE')
          AND EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members a WHERE a.member=r.oid AND a.roleid=m.oid AND NOT a.admin_option)
          AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members a WHERE a.member=r.oid AND (a.roleid<>m.oid OR a.admin_option))
    );
$$;
REVOKE ALL ON FUNCTION recovery_authority.is_runtime_login(oid) FROM PUBLIC;

-- Owner-only CAS, NULL expected means initial enrollment.
-- Operator must independently stop and isolate all writers before calling.
CREATE FUNCTION recovery_authority.bind_runtime_login(p_realm text,p_expected text,p_new text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous_name text; new_oid oid;
BEGIN
    IF p_new IS NULL OR p_new='' THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm
      AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF NOT EXISTS(SELECT 1 FROM recovery_authority.exclusive_runtime_realm WHERE realm=p_realm)
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
       THEN RETURN false; END IF;
    SELECT login_name::text INTO previous_name FROM recovery_authority.runtime_login_binding
      WHERE realm=p_realm AND retired_at IS NULL;
    IF previous_name IS DISTINCT FROM p_expected THEN RETURN false; END IF;
    SELECT oid INTO new_oid FROM pg_catalog.pg_roles WHERE rolname::text=p_new;
    IF NOT FOUND OR recovery_authority.is_runtime_login(new_oid) IS DISTINCT FROM true THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE login_oid=new_oid OR login_name::text=p_new)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.runtime_login_binding SET retired_at=clock_timestamp()
      WHERE realm=p_realm AND retired_at IS NULL;
    INSERT INTO recovery_authority.runtime_login_binding(realm,login_oid,login_name) VALUES(p_realm,new_oid,p_new::name);
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.bind_runtime_login(text,text,text) FROM PUBLIC;

-- Evaluate under the realm lock; unbound realms retain existing behavior.
CREATE FUNCTION recovery_authority.runtime_login_allowed(p_realm text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT NOT EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE realm=p_realm)
       OR EXISTS(
           SELECT 1 FROM recovery_authority.runtime_login_binding b
           JOIN pg_catalog.pg_roles r ON r.oid=b.login_oid AND r.rolname=b.login_name
           WHERE b.realm=p_realm AND b.retired_at IS NULL AND r.rolname=session_user
             AND recovery_authority.is_runtime_login(r.oid));
$$;
REVOKE ALL ON FUNCTION recovery_authority.runtime_login_allowed(text) FROM PUBLIC;

-- open_runtime_window already calls begin_mutation.
CREATE OR REPLACE FUNCTION recovery_authority.begin_mutation(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF p_operation IS NULL OR p_operation='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF recovery_authority.runtime_login_allowed(p_realm) IS DISTINCT FROM true THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
        THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
        VALUES(p_realm,p_operation) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
CREATE OR REPLACE FUNCTION recovery_authority.complete_mutation(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF recovery_authority.runtime_login_allowed(p_realm) IS DISTINCT FROM true THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND window_id=p_operation)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND handoff_id=p_operation)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
        WHERE realm=p_realm AND operation_id=p_operation AND NOT completed;
    RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION recovery_authority.begin_mutation(text,uuid),recovery_authority.complete_mutation(text,uuid) FROM PUBLIC;
COMMIT;
-- Separate credential custody, storage ACL fencing and process isolation remain mandatory.
-- No activation, quarantine removal or automatic failover.
