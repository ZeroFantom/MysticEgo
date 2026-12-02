-- Additive migration on the independent authority database only, after handoff/target.
-- Conservative durable single-writer admission, not physical host fencing.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.exclusive_runtime_realm(
    realm text PRIMARY KEY REFERENCES recovery_authority.realm_state(realm),
    enabled_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON recovery_authority.exclusive_runtime_realm FROM PUBLIC;

-- One-way opt-in. The offline owner must independently stop all existing
-- writers and reconcile receipts before enabling. No runtime disable API.
CREATE FUNCTION recovery_authority.enable_exclusive_runtime(p_realm text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.exclusive_runtime_realm(realm) VALUES(p_realm) ON CONFLICT DO NOTHING;
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.enable_exclusive_runtime(text) FROM PUBLIC;

-- Replace the EXISTING guarded startup entry point. All callers of this
-- function, including earlier guarded binaries, observe the same realm policy.
-- Serialize enrollment, startup, mutation and recovery reservations.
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
    IF NOT recovery_authority.begin_mutation(p_realm,p_window) THEN RETURN false; END IF;
    INSERT INTO recovery_authority.runtime_window(realm,window_id) VALUES(p_realm,p_window);
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.open_runtime_window(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION recovery_authority.open_runtime_window(text,uuid) TO mystic_recovery_mutator;
COMMIT;
-- An unknown or crashed process never expires out of this durable admission.
-- Only the existing offline owner close procedure may release its exact window,
-- after independent proof that the original writers really stopped.
-- No activation, session lease, auto-failover or quarantine bypass.
