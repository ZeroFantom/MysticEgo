-- Additive upgrade after recovery-authority-provisioning.sql.
-- Run only on the independent authority DB as its trusted administrator.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.runtime_window(
    realm text NOT NULL,
    window_id uuid NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    closed_at timestamptz NULL,
    PRIMARY KEY(realm,window_id),
    FOREIGN KEY(realm,window_id) REFERENCES recovery_authority.pending_mutation(realm,operation_id));
REVOKE ALL ON recovery_authority.runtime_window FROM PUBLIC;
CREATE FUNCTION recovery_authority.open_runtime_window(p_realm text,p_window uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT recovery_authority.begin_mutation(p_realm,p_window) THEN RETURN false; END IF;
    INSERT INTO recovery_authority.runtime_window(realm,window_id) VALUES(p_realm,p_window);
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.open_runtime_window(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION recovery_authority.open_runtime_window(text,uuid) TO mystic_recovery_mutator;

-- Existing runtime mutation role must not close these windows through complete_mutation.
CREATE OR REPLACE FUNCTION recovery_authority.complete_mutation(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND window_id=p_operation)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
        WHERE realm=p_realm AND operation_id=p_operation AND NOT completed;
    RETURN FOUND;
END
$$;

-- Deliberately owner-only. Execute only after independently establishing all
-- corresponding writers have stopped and the original source is authoritative.
-- Never use this to authorize a restored copy or clear a missing mutation receipt.
CREATE FUNCTION recovery_authority.close_runtime_window(p_realm text,p_window uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.runtime_window SET closed_at=clock_timestamp()
        WHERE realm=p_realm AND window_id=p_window AND closed_at IS NULL;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
        WHERE realm=p_realm AND operation_id=p_window AND NOT completed;
    IF NOT FOUND THEN RAISE EXCEPTION 'Runtime marker missing'; END IF;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.close_runtime_window(text,uuid) FROM PUBLIC;
COMMIT;
