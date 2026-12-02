-- Independent authority migration after failed-cutover. Bound realms require
-- an existing durable runtime window for ordinary mutation admission.
-- Older unbound realms retain their existing contract.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;

-- Internal helper only; both public callers hold the exact realm lock.
CREATE FUNCTION recovery_authority.record_runtime_mutation_locked(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF p_operation IS NULL OR p_operation='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    IF recovery_authority.runtime_login_allowed(p_realm) IS DISTINCT FROM true
       OR EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE realm=p_realm AND released_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
      VALUES(p_realm,p_operation) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.record_runtime_mutation_locked(text,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION recovery_authority.begin_mutation(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE realm=p_realm)
       AND NOT EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       THEN RETURN false; END IF;
    RETURN recovery_authority.record_runtime_mutation_locked(p_realm,p_operation);
END
$$;

-- Startup is the only ordinary path that creates a window. Do not call the
-- public begin_mutation here; a bound realm is not yet admitted.
CREATE OR REPLACE FUNCTION recovery_authority.open_runtime_window(p_realm text,p_window uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.exclusive_runtime_realm WHERE realm=p_realm)
       AND (
          EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
          OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       ) THEN RETURN false; END IF;
    IF NOT recovery_authority.record_runtime_mutation_locked(p_realm,p_window) THEN RETURN false; END IF;
    INSERT INTO recovery_authority.runtime_window(realm,window_id) VALUES(p_realm,p_window);
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.begin_mutation(text,uuid),recovery_authority.open_runtime_window(text,uuid) FROM PUBLIC;
-- Completion of a previously committed ordinary mutation remains possible after
-- owner closure: existing receipt reconciliation must not be made impossible.
COMMIT;
-- A shared/copied runtime credential is still not a physical process identity.
-- No activation, quarantine removal or production deployment.
