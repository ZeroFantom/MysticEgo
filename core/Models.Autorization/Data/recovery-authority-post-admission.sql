-- Independent authority, after restored-admission. Offline owner only.
-- External fencing and custody are prerequisites; evidence is a report digest,
-- not proof of process death. Never activate or remove quarantine.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.post_admission_reconciliation(
    realm text NOT NULL,
    handoff_id uuid NOT NULL UNIQUE,
    replacement_hold_id uuid NOT NULL UNIQUE,
    failed_login_oid oid NOT NULL,
    replacement_login_oid oid NOT NULL,
    reconciled_generation bigint NOT NULL,
    evidence_sha256 text NOT NULL CHECK(evidence_sha256 ~ '^[0-9A-F]{64}$'),
    reconciled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(realm,handoff_id),
    FOREIGN KEY(realm,handoff_id) REFERENCES recovery_authority.restored_runtime_admission(realm,handoff_id),
    FOREIGN KEY(realm,replacement_hold_id) REFERENCES recovery_authority.offline_hold(realm,hold_id),
    FOREIGN KEY(realm,failed_login_oid) REFERENCES recovery_authority.runtime_login_binding(realm,login_oid),
    FOREIGN KEY(realm,replacement_login_oid) REFERENCES recovery_authority.runtime_login_binding(realm,login_oid));
REVOKE ALL ON recovery_authority.post_admission_reconciliation FROM PUBLIC;
CREATE FUNCTION recovery_authority.reconcile_restored_admission(
    p_realm text,p_handoff uuid,p_window uuid,p_generation bigint,p_expected text,
    p_new text,p_new_hold uuid,p_evidence text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE failed_oid oid; new_oid oid;
BEGIN
    IF p_generation IS NULL OR p_generation<=0 OR p_generation>=9223372036854775807
       OR p_handoff IS NULL OR p_window IS NULL OR p_new_hold IS NULL
       OR p_new_hold='00000000-0000-0000-0000-000000000000'::uuid
       OR p_expected IS NULL OR p_new IS NULL OR p_expected=p_new
       OR p_evidence IS NULL OR p_evidence !~ '^[0-9A-F]{64}$' THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm
      AND generation=p_generation AND envelope_sha256 IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT c.new_login_oid INTO failed_oid
      FROM recovery_authority.restored_runtime_admission a
      JOIN recovery_authority.cutover_preparation c ON c.realm=a.realm AND c.handoff_id=a.handoff_id
      JOIN recovery_authority.runtime_window w ON w.realm=a.realm AND w.window_id=a.window_id
      JOIN recovery_authority.runtime_login_binding n ON n.realm=c.realm AND n.login_oid=c.new_login_oid
      WHERE a.realm=p_realm AND a.handoff_id=p_handoff AND a.window_id=p_window
        AND a.admitted_generation<=p_generation AND w.closed_at IS NULL
        AND n.retired_at IS NULL AND n.login_name::text=p_expected;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL AND window_id<>p_window)
       OR EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE realm=p_realm AND released_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed AND operation_id<>p_window)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND operation_id=p_window AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.post_admission_reconciliation WHERE handoff_id=p_handoff OR replacement_hold_id=p_new_hold)
       OR EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE hold_id=p_new_hold)
       THEN RETURN false; END IF;
    SELECT oid INTO new_oid FROM pg_catalog.pg_roles WHERE rolname::text=p_new;
    IF NOT FOUND OR recovery_authority.is_runtime_login(new_oid) IS DISTINCT FROM true
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE login_oid=new_oid OR login_name::text=p_new)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_target WHERE login_oid=new_oid OR login_name::text=p_new)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.offline_hold(realm,hold_id) VALUES(p_realm,p_new_hold);
    UPDATE recovery_authority.runtime_login_binding SET retired_at=clock_timestamp()
      WHERE realm=p_realm AND login_oid=failed_oid AND retired_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Failed runtime binding missing'; END IF;
    INSERT INTO recovery_authority.runtime_login_binding(realm,login_oid,login_name) VALUES(p_realm,new_oid,p_new::name);
    UPDATE recovery_authority.runtime_window SET closed_at=clock_timestamp()
      WHERE realm=p_realm AND window_id=p_window AND closed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Admission window missing'; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
      WHERE realm=p_realm AND operation_id=p_window AND NOT completed;
    IF NOT FOUND THEN RAISE EXCEPTION 'Admission marker missing'; END IF;
    INSERT INTO recovery_authority.post_admission_reconciliation(realm,handoff_id,replacement_hold_id,failed_login_oid,replacement_login_oid,reconciled_generation,evidence_sha256)
      VALUES(p_realm,p_handoff,p_new_hold,failed_oid,new_oid,p_generation+1,p_evidence);
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.reconcile_restored_admission(text,uuid,uuid,bigint,text,text,uuid,text) FROM PUBLIC;
-- Explicit grant to independently provisioned owner only; never to mutators.
CREATE OR REPLACE FUNCTION recovery_authority.cancel_offline_hold(p_realm text,p_hold uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.post_admission_reconciliation WHERE realm=p_realm AND replacement_hold_id=p_hold) THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.failed_cutover_reconciliation WHERE realm=p_realm AND replacement_hold_id=p_hold) THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL AND admitted_at IS NULL)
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
COMMIT;
