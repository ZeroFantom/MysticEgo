-- Independent authority migration after offline-hold. Owner-approved preparation
-- only: rotate runtime identity atomically while all admission remains blocked.
-- No activation, runtime lease or quarantine removal. External fencing is mandatory.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.cutover_preparation(
    realm text NOT NULL,
    handoff_id uuid NOT NULL UNIQUE,
    hold_id uuid NOT NULL UNIQUE,
    review_generation bigint NOT NULL,
    old_login_oid oid NOT NULL,
    new_login_oid oid NOT NULL,
    evidence_sha256 text NOT NULL CHECK(evidence_sha256 ~ '^[0-9A-F]{64}$'),
    prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(realm,handoff_id),
    FOREIGN KEY(realm,review_generation) REFERENCES recovery_authority.activation_handoff(realm,review_generation),
    FOREIGN KEY(realm,hold_id) REFERENCES recovery_authority.offline_hold(realm,hold_id),
    FOREIGN KEY(realm,old_login_oid) REFERENCES recovery_authority.runtime_login_binding(realm,login_oid),
    FOREIGN KEY(realm,new_login_oid) REFERENCES recovery_authority.runtime_login_binding(realm,login_oid));
REVOKE ALL ON recovery_authority.cutover_preparation FROM PUBLIC;

-- The evidence digest is an owner assertion tied to an independently retained
-- fencing/custody report, NOT an attestation that the physical checks happened.
CREATE FUNCTION recovery_authority.prepare_runtime_cutover(
    p_realm text,p_hold uuid,p_handoff uuid,p_generation bigint,p_review uuid,
    p_target uuid,p_candidate text,p_expected text,p_new text,p_evidence text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE old_oid oid; new_oid oid;
BEGIN
    IF p_generation IS NULL OR p_generation<=0 OR p_generation>=9223372036854775806
       OR p_expected IS NULL OR p_new IS NULL OR p_expected=p_new
       OR p_evidence IS NULL OR p_evidence !~ '^[0-9A-F]{64}$'
       THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm
      AND generation=p_generation+1 AND envelope_sha256 IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF NOT EXISTS(SELECT 1 FROM recovery_authority.offline_hold
           WHERE realm=p_realm AND hold_id=p_hold AND released_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed AND operation_id<>p_handoff)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND operation_id=p_handoff AND NOT completed)
       OR NOT EXISTS(
           SELECT 1 FROM recovery_authority.activation_handoff h
           JOIN recovery_authority.activation_review a ON a.realm=h.realm AND a.generation=h.review_generation
           JOIN recovery_authority.activation_target t ON t.realm=a.realm AND t.target_id=a.target_id AND t.login_oid=h.target_login_oid
           JOIN pg_catalog.pg_roles r ON r.oid=t.login_oid AND r.rolname=t.login_name
           WHERE h.realm=p_realm AND h.handoff_id=p_handoff AND h.review_generation=p_generation
             AND h.abandoned_at IS NULL AND h.target_acknowledged_at IS NOT NULL
             AND a.review_id=p_review AND a.target_id=p_target AND a.candidate_sha256=p_candidate
             AND a.claimed_at IS NOT NULL AND a.expires_at>clock_timestamp()
             AND recovery_authority.is_dedicated_activation_target(r.oid))
       OR EXISTS(SELECT 1 FROM recovery_authority.cutover_preparation WHERE hold_id=p_hold OR handoff_id=p_handoff)
       THEN RETURN false; END IF;
    SELECT login_oid INTO old_oid FROM recovery_authority.runtime_login_binding
      WHERE realm=p_realm AND login_name::text=p_expected AND retired_at IS NULL;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT oid INTO new_oid FROM pg_catalog.pg_roles WHERE rolname::text=p_new;
    IF NOT FOUND OR recovery_authority.is_runtime_login(new_oid) IS DISTINCT FROM true
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE login_oid=new_oid OR login_name::text=p_new)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_target WHERE login_oid=new_oid OR login_name::text=p_new)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.runtime_login_binding SET retired_at=clock_timestamp()
      WHERE realm=p_realm AND login_oid=old_oid AND retired_at IS NULL;
    INSERT INTO recovery_authority.runtime_login_binding(realm,login_oid,login_name) VALUES(p_realm,new_oid,p_new::name);
    INSERT INTO recovery_authority.cutover_preparation(realm,handoff_id,hold_id,review_generation,old_login_oid,new_login_oid,evidence_sha256)
      VALUES(p_realm,p_handoff,p_hold,p_generation,old_oid,new_oid,p_evidence);
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.prepare_runtime_cutover(text,uuid,uuid,bigint,uuid,uuid,text,text,text,text) FROM PUBLIC;

-- After irreversible identity rotation, generic abandonment must not silently
-- turn into a path to ordinary startup. A dedicated reconciliation transition
-- will be required; uncertain outcomes remain fenced. Never auto-release.
CREATE OR REPLACE FUNCTION recovery_authority.abandon_activation_handoff(p_realm text,p_handoff uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.cutover_preparation WHERE realm=p_realm AND handoff_id=p_handoff)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.activation_handoff SET abandoned_at=clock_timestamp()
      WHERE realm=p_realm AND handoff_id=p_handoff AND abandoned_at IS NULL;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
      WHERE realm=p_realm AND operation_id=p_handoff AND NOT completed;
    IF NOT FOUND THEN RAISE EXCEPTION 'Handoff marker missing'; END IF;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.abandon_activation_handoff(text,uuid) FROM PUBLIC;
COMMIT;
-- Holds and handoff remain active. This migration deliberately has no release
-- or runtime activation transition; not ready for deployment.
