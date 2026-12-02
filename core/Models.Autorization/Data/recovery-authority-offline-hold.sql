-- Additive independent Authority migration after runtime-login.
-- Hold guarded starts and mutations BEFORE checkpoint publication and handoff.
-- Offline owner must independently establish physical storage/process fencing.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.offline_hold(
    realm text NOT NULL REFERENCES recovery_authority.exclusive_runtime_realm(realm),
    hold_id uuid NOT NULL UNIQUE CHECK(hold_id<>'00000000-0000-0000-0000-000000000000'::uuid),
    entered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz NULL,
    PRIMARY KEY(realm,hold_id));
CREATE UNIQUE INDEX offline_hold_one_active ON recovery_authority.offline_hold(realm) WHERE released_at IS NULL;
REVOKE ALL ON recovery_authority.offline_hold FROM PUBLIC;

CREATE FUNCTION recovery_authority.enter_offline_hold(p_realm text,p_hold uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF p_hold IS NULL OR p_hold='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF NOT EXISTS(SELECT 1 FROM recovery_authority.exclusive_runtime_realm WHERE realm=p_realm)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE realm=p_realm AND retired_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE realm=p_realm AND released_at IS NULL)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.offline_hold(realm,hold_id) VALUES(p_realm,p_hold) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.enter_offline_hold(text,uuid) FROM PUBLIC;

-- Explicit cancellation, NOT activation. Existing handoff must first be
-- independently abandoned. Invalidate checkpoint before unblocking old path.
CREATE FUNCTION recovery_authority.cancel_offline_hold(p_realm text,p_hold uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.offline_hold SET released_at=clock_timestamp()
      WHERE realm=p_realm AND hold_id=p_hold AND released_at IS NULL;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.cancel_offline_hold(text,uuid) FROM PUBLIC;

-- Existing guarded startup invokes begin_mutation. Publication can proceed
-- because the hold is not a pending mutation and does not authorize writes.
CREATE OR REPLACE FUNCTION recovery_authority.begin_mutation(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF p_operation IS NULL OR p_operation='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF recovery_authority.runtime_login_allowed(p_realm) IS DISTINCT FROM true THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE realm=p_realm AND released_at IS NULL) THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
        THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
        VALUES(p_realm,p_operation) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;

REVOKE ALL ON FUNCTION recovery_authority.begin_mutation(text,uuid) FROM PUBLIC;
COMMIT;
-- No expiry, auto-release, activation, quarantine removal or physical fencing.
