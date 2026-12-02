-- Independent authority only, after startup-intent. Reconcile a failed or
-- uncertain cutover WITHOUT admitting either the failed or replacement runtime.
-- External fencing of every possibly-started process and store is mandatory.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.failed_cutover_reconciliation(
    realm text NOT NULL,
    handoff_id uuid NOT NULL UNIQUE,
    replacement_hold_id uuid NOT NULL UNIQUE,
    failed_login_oid oid NOT NULL,
    replacement_login_oid oid NOT NULL,
    evidence_sha256 text NOT NULL CHECK(evidence_sha256 ~ '^[0-9A-F]{64}$'),
    reconciled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(realm,handoff_id),
    FOREIGN KEY(realm,handoff_id) REFERENCES recovery_authority.cutover_preparation(realm,handoff_id),
    FOREIGN KEY(realm,replacement_hold_id) REFERENCES recovery_authority.offline_hold(realm,hold_id),
    FOREIGN KEY(realm,failed_login_oid) REFERENCES recovery_authority.runtime_login_binding(realm,login_oid),
    FOREIGN KEY(realm,replacement_login_oid) REFERENCES recovery_authority.runtime_login_binding(realm,login_oid));
REVOKE ALL ON recovery_authority.failed_cutover_reconciliation FROM PUBLIC;

-- The owner asserts independently verified fencing/custody and a decision to
-- discard the failed candidate. This is not a storage/process attestation.
-- Expiry is deliberately NOT a prerequisite: owner may abort before or after it.
CREATE FUNCTION recovery_authority.reconcile_failed_cutover(
    p_realm text,p_hold uuid,p_handoff uuid,p_generation bigint,p_expected text,
    p_new text,p_new_hold uuid,p_evidence text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE failed_oid oid; new_oid oid;
BEGIN
    IF p_generation IS NULL OR p_generation<=0 OR p_generation>=9223372036854775807
       OR p_hold IS NULL OR p_handoff IS NULL OR p_new_hold IS NULL
       OR p_new_hold='00000000-0000-0000-0000-000000000000'::uuid
       OR p_new_hold=p_hold OR p_expected IS NULL OR p_new IS NULL OR p_expected=p_new
       OR p_evidence IS NULL OR p_evidence !~ '^[0-9A-F]{64}$'
       THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm
      AND generation=p_generation AND envelope_sha256 IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT c.new_login_oid INTO failed_oid
      FROM recovery_authority.cutover_preparation c
      JOIN recovery_authority.activation_handoff h ON h.realm=c.realm AND h.handoff_id=c.handoff_id AND h.review_generation=c.review_generation
      JOIN recovery_authority.offline_hold f ON f.realm=c.realm AND f.hold_id=c.hold_id
      JOIN recovery_authority.runtime_login_binding n ON n.realm=c.realm AND n.login_oid=c.new_login_oid
      JOIN recovery_authority.runtime_login_binding o ON o.realm=c.realm AND o.login_oid=c.old_login_oid
      WHERE c.realm=p_realm AND c.hold_id=p_hold AND c.handoff_id=p_handoff
        AND c.review_generation+2=p_generation AND h.abandoned_at IS NULL
        AND f.released_at IS NULL AND n.retired_at IS NULL AND o.retired_at IS NOT NULL
        AND n.login_name::text=p_expected;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed AND operation_id<>p_handoff)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND operation_id=p_handoff AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.failed_cutover_reconciliation WHERE handoff_id=p_handoff OR replacement_hold_id=p_new_hold)
       OR EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE hold_id=p_new_hold)
       THEN RETURN false; END IF;
    SELECT oid INTO new_oid FROM pg_catalog.pg_roles WHERE rolname::text=p_new;
    IF NOT FOUND OR recovery_authority.is_runtime_login(new_oid) IS DISTINCT FROM true
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE login_oid=new_oid OR login_name::text=p_new)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_target WHERE login_oid=new_oid OR login_name::text=p_new)
       THEN RETURN false; END IF;
    -- The realm lock covers every change. There is no observable unheld state.
    UPDATE recovery_authority.runtime_login_binding SET retired_at=clock_timestamp()
      WHERE realm=p_realm AND login_oid=failed_oid AND retired_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Failed runtime binding missing'; END IF;
    INSERT INTO recovery_authority.runtime_login_binding(realm,login_oid,login_name) VALUES(p_realm,new_oid,p_new::name);
    UPDATE recovery_authority.offline_hold SET released_at=clock_timestamp()
      WHERE realm=p_realm AND hold_id=p_hold AND released_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Failed hold missing'; END IF;
    INSERT INTO recovery_authority.offline_hold(realm,hold_id) VALUES(p_realm,p_new_hold);
    UPDATE recovery_authority.activation_handoff SET abandoned_at=clock_timestamp()
      WHERE realm=p_realm AND handoff_id=p_handoff AND abandoned_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Failed handoff missing'; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
      WHERE realm=p_realm AND operation_id=p_handoff AND NOT completed;
    IF NOT FOUND THEN RAISE EXCEPTION 'Failed pending marker missing'; END IF;
    INSERT INTO recovery_authority.failed_cutover_reconciliation(realm,handoff_id,replacement_hold_id,failed_login_oid,replacement_login_oid,evidence_sha256)
      VALUES(p_realm,p_handoff,p_new_hold,failed_oid,new_oid,p_evidence);
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.reconcile_failed_cutover(text,uuid,uuid,bigint,text,text,uuid,text) FROM PUBLIC;

-- A replacement recovery hold cannot be cancelled into ordinary startup.
-- It is only for a new independently verified recovery cycle.
CREATE OR REPLACE FUNCTION recovery_authority.cancel_offline_hold(p_realm text,p_hold uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.failed_cutover_reconciliation WHERE realm=p_realm AND replacement_hold_id=p_hold) THEN RETURN false; END IF;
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
COMMIT;
-- Old receipts are retained; their generation and handoff are invalid.
-- No activation, quarantine removal, automatic failover or physical fencing.
