-- Independent authority only, after bound-window-mutation.
-- Atomic transfer of the exact approved offline handoff into a durable runtime
-- window. No filesystem marker removal, no automatic startup, no expiry unlock.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
ALTER TABLE recovery_authority.activation_handoff ADD COLUMN admitted_at timestamptz NULL,
    ADD CONSTRAINT handoff_terminal_once CHECK(abandoned_at IS NULL OR admitted_at IS NULL);
DROP INDEX recovery_authority.activation_handoff_one_active;
CREATE UNIQUE INDEX activation_handoff_one_active ON recovery_authority.activation_handoff(realm)
    WHERE abandoned_at IS NULL AND admitted_at IS NULL;
CREATE TABLE recovery_authority.restored_runtime_admission(
    realm text NOT NULL,
    handoff_id uuid NOT NULL UNIQUE,
    intent_id uuid NOT NULL UNIQUE REFERENCES recovery_authority.startup_intent(intent_id),
    window_id uuid NOT NULL UNIQUE,
    candidate_sha256 text NOT NULL CHECK(candidate_sha256 ~ '^[0-9A-F]{64}$'),
    evidence_sha256 text NOT NULL CHECK(evidence_sha256 ~ '^[0-9A-F]{64}$'),
    admitted_generation bigint NOT NULL,
    admitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(realm,handoff_id),
    FOREIGN KEY(realm,handoff_id) REFERENCES recovery_authority.cutover_preparation(realm,handoff_id),
    FOREIGN KEY(realm,window_id) REFERENCES recovery_authority.runtime_window(realm,window_id));
REVOKE ALL ON recovery_authority.restored_runtime_admission FROM PUBLIC;

-- Preserve the latest definitions and existing grants; distinguish successful
-- admission from abandonment everywhere an active handoff is tested.
CREATE OR REPLACE FUNCTION recovery_authority.register_activation_target(p_realm text,p_target uuid,p_login name)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE role_id oid;
BEGIN
    IF p_target IS NULL OR p_target='00000000-0000-0000-0000-000000000000'::uuid OR p_login IS NULL THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL AND admitted_at IS NULL)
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
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL AND admitted_at IS NULL)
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

CREATE OR REPLACE FUNCTION recovery_authority.acknowledge_activation_target(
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
        AND h.abandoned_at IS NULL AND h.admitted_at IS NULL AND h.target_acknowledged_at IS NULL AND h.target_login_oid=caller
        AND a.realm=h.realm AND a.generation=h.review_generation AND a.target_id=p_target
        AND a.review_id=p_review AND a.candidate_sha256=p_candidate AND a.expires_at>clock_timestamp()
        AND t.realm=h.realm AND t.target_id=a.target_id AND t.login_oid=caller AND t.login_name=session_user
        AND EXISTS(SELECT 1 FROM recovery_authority.pending_mutation p
                   WHERE p.realm=h.realm AND p.operation_id=h.handoff_id AND NOT p.completed);
    RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION recovery_authority.enable_exclusive_runtime(p_realm text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL AND admitted_at IS NULL)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.exclusive_runtime_realm(realm) VALUES(p_realm) ON CONFLICT DO NOTHING;
    RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION recovery_authority.bind_runtime_login(p_realm text,p_expected text,p_new text)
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
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL AND admitted_at IS NULL)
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

CREATE OR REPLACE FUNCTION recovery_authority.enter_offline_hold(p_realm text,p_hold uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF p_hold IS NULL OR p_hold='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF NOT EXISTS(SELECT 1 FROM recovery_authority.exclusive_runtime_realm WHERE realm=p_realm)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.runtime_login_binding WHERE realm=p_realm AND retired_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND closed_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL AND admitted_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE realm=p_realm AND released_at IS NULL)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.offline_hold(realm,hold_id) VALUES(p_realm,p_hold) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION recovery_authority.cancel_offline_hold(p_realm text,p_hold uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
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

CREATE OR REPLACE FUNCTION recovery_authority.prepare_runtime_cutover(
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
             AND h.abandoned_at IS NULL AND h.admitted_at IS NULL AND h.target_acknowledged_at IS NOT NULL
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

CREATE OR REPLACE FUNCTION recovery_authority.abandon_activation_handoff(p_realm text,p_handoff uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.cutover_preparation WHERE realm=p_realm AND handoff_id=p_handoff)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.activation_handoff SET abandoned_at=clock_timestamp()
      WHERE realm=p_realm AND handoff_id=p_handoff AND abandoned_at IS NULL AND admitted_at IS NULL;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
      WHERE realm=p_realm AND operation_id=p_handoff AND NOT completed;
    IF NOT FOUND THEN RAISE EXCEPTION 'Handoff marker missing'; END IF;
    RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION recovery_authority.valid_startup_preparation(
    p_realm text,p_hold uuid,p_handoff uuid,p_candidate text,p_evidence text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT EXISTS(
      SELECT 1 FROM recovery_authority.cutover_preparation c
      JOIN recovery_authority.realm_state s ON s.realm=c.realm
      JOIN recovery_authority.offline_hold f ON f.realm=c.realm AND f.hold_id=c.hold_id
      JOIN recovery_authority.activation_handoff h ON h.realm=c.realm AND h.handoff_id=c.handoff_id AND h.review_generation=c.review_generation
      JOIN recovery_authority.activation_review a ON a.realm=c.realm AND a.generation=c.review_generation
      JOIN recovery_authority.activation_target t ON t.realm=a.realm AND t.target_id=a.target_id AND t.login_oid=h.target_login_oid
      JOIN pg_catalog.pg_roles tr ON tr.oid=t.login_oid AND tr.rolname=t.login_name
      JOIN recovery_authority.runtime_login_binding n ON n.realm=c.realm AND n.login_oid=c.new_login_oid
      JOIN pg_catalog.pg_roles nr ON nr.oid=n.login_oid AND nr.rolname=n.login_name
      JOIN recovery_authority.runtime_login_binding o ON o.realm=c.realm AND o.login_oid=c.old_login_oid
      WHERE c.realm=p_realm AND c.hold_id=p_hold AND c.handoff_id=p_handoff
        AND c.evidence_sha256=p_evidence AND a.candidate_sha256=p_candidate
        AND s.generation=c.review_generation+2 AND s.envelope_sha256 IS NULL
        AND f.released_at IS NULL AND h.abandoned_at IS NULL AND h.admitted_at IS NULL AND h.target_acknowledged_at IS NOT NULL
        AND a.claimed_at IS NOT NULL AND a.expires_at>clock_timestamp()
        AND n.retired_at IS NULL AND o.retired_at IS NOT NULL
        AND recovery_authority.is_runtime_login(nr.oid)
        AND recovery_authority.is_dedicated_activation_target(tr.oid)
        AND EXISTS(SELECT 1 FROM recovery_authority.pending_mutation p WHERE p.realm=c.realm AND p.operation_id=c.handoff_id AND NOT p.completed)
        AND NOT EXISTS(SELECT 1 FROM recovery_authority.pending_mutation p WHERE p.realm=c.realm AND p.operation_id<>c.handoff_id AND NOT p.completed)
        AND NOT EXISTS(SELECT 1 FROM recovery_authority.runtime_window w WHERE w.realm=c.realm AND w.closed_at IS NULL)
    );
$$;

CREATE OR REPLACE FUNCTION recovery_authority.reconcile_failed_cutover(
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
        AND c.review_generation+2=p_generation AND h.abandoned_at IS NULL AND h.admitted_at IS NULL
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
      WHERE realm=p_realm AND handoff_id=p_handoff AND abandoned_at IS NULL AND admitted_at IS NULL;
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

CREATE OR REPLACE FUNCTION recovery_authority.record_runtime_mutation_locked(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF p_operation IS NULL OR p_operation='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    IF recovery_authority.runtime_login_allowed(p_realm) IS DISTINCT FROM true
       OR EXISTS(SELECT 1 FROM recovery_authority.offline_hold WHERE realm=p_realm AND released_at IS NULL)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL AND admitted_at IS NULL)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation<9223372036854775807)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
      VALUES(p_realm,p_operation) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;

-- The exact successor LOGIN may consume an already claimed, unexpired intent.
-- The owner-issued intent and evidence digest refer to external writer fencing
-- and custody. They do not prove physical isolation; the operator must establish it.
CREATE FUNCTION recovery_authority.admit_restored_runtime(
    p_realm text,p_hold uuid,p_handoff uuid,p_intent uuid,p_window uuid,p_candidate text,p_evidence text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE next_generation bigint;
BEGIN
    IF p_window IS NULL OR p_window='00000000-0000-0000-0000-000000000000'::uuid
       OR p_window=p_handoff OR p_intent IS NULL THEN RETURN false; END IF;
    SELECT generation+1 INTO next_generation FROM recovery_authority.realm_state
      WHERE realm=p_realm AND generation<9223372036854775807 FOR UPDATE;
    IF NOT FOUND OR recovery_authority.runtime_login_allowed(p_realm) IS DISTINCT FROM true
       OR recovery_authority.valid_startup_preparation(p_realm,p_hold,p_handoff,p_candidate,p_evidence) IS DISTINCT FROM true
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.startup_intent WHERE realm=p_realm
            AND handoff_id=p_handoff AND intent_id=p_intent AND candidate_sha256=p_candidate
            AND claimed_at IS NOT NULL AND expires_at>clock_timestamp())
       OR EXISTS(SELECT 1 FROM recovery_authority.restored_runtime_admission WHERE handoff_id=p_handoff OR intent_id=p_intent OR window_id=p_window)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id) VALUES(p_realm,p_window) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO recovery_authority.runtime_window(realm,window_id) VALUES(p_realm,p_window);
    UPDATE recovery_authority.activation_handoff SET admitted_at=clock_timestamp()
      WHERE realm=p_realm AND handoff_id=p_handoff AND abandoned_at IS NULL AND admitted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Admission handoff missing'; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
      WHERE realm=p_realm AND operation_id=p_handoff AND NOT completed;
    IF NOT FOUND THEN RAISE EXCEPTION 'Admission reservation missing'; END IF;
    UPDATE recovery_authority.offline_hold SET released_at=clock_timestamp()
      WHERE realm=p_realm AND hold_id=p_hold AND released_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Admission hold missing'; END IF;
    UPDATE recovery_authority.realm_state SET generation=next_generation,envelope_sha256=NULL WHERE realm=p_realm;
    INSERT INTO recovery_authority.restored_runtime_admission(realm,handoff_id,intent_id,window_id,candidate_sha256,evidence_sha256,admitted_generation)
      VALUES(p_realm,p_handoff,p_intent,p_window,p_candidate,p_evidence,next_generation);
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.admit_restored_runtime(text,uuid,uuid,uuid,uuid,text,text) FROM PUBLIC;
-- Explicitly grant only for an isolated acceptance fixture until actual Auth
-- startup and post-admission crash reconciliation have been verified.
-- No production grant to the general mutator role.

-- An uncertain restored admission must not be closed by generic window close.
-- Retain durable evidence until dedicated reconciliation is implemented.
CREATE OR REPLACE FUNCTION recovery_authority.close_runtime_window(p_realm text,p_window uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.restored_runtime_admission WHERE realm=p_realm AND window_id=p_window)
       THEN RETURN false; END IF;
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
-- No production activation; quarantine remains intact. Unknown admission outcome
-- retains a durable write window and requires dedicated recovery.
