-- Independent authority only, after cutover-preparation.
-- One-use startup intent is a receipt, NOT authority to open Auth storage.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.startup_intent(
    realm text NOT NULL,
    handoff_id uuid NOT NULL UNIQUE,
    intent_id uuid NOT NULL UNIQUE CHECK(intent_id<>'00000000-0000-0000-0000-000000000000'::uuid),
    candidate_sha256 text NOT NULL CHECK(candidate_sha256 ~ '^[0-9A-F]{64}$'),
    issued_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    claimed_at timestamptz NULL,
    PRIMARY KEY(realm,handoff_id),
    FOREIGN KEY(realm,handoff_id) REFERENCES recovery_authority.cutover_preparation(realm,handoff_id));
REVOKE ALL ON recovery_authority.startup_intent FROM PUBLIC;

-- Caller holds the realm row. Recheck all durable preparation inputs and
-- the live restricted successor and acknowledgement role, not just receipt IDs.
CREATE FUNCTION recovery_authority.valid_startup_preparation(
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
        AND f.released_at IS NULL AND h.abandoned_at IS NULL AND h.target_acknowledged_at IS NOT NULL
        AND a.claimed_at IS NOT NULL AND a.expires_at>clock_timestamp()
        AND n.retired_at IS NULL AND o.retired_at IS NOT NULL
        AND recovery_authority.is_runtime_login(nr.oid)
        AND recovery_authority.is_dedicated_activation_target(tr.oid)
        AND EXISTS(SELECT 1 FROM recovery_authority.pending_mutation p WHERE p.realm=c.realm AND p.operation_id=c.handoff_id AND NOT p.completed)
        AND NOT EXISTS(SELECT 1 FROM recovery_authority.pending_mutation p WHERE p.realm=c.realm AND p.operation_id<>c.handoff_id AND NOT p.completed)
        AND NOT EXISTS(SELECT 1 FROM recovery_authority.runtime_window w WHERE w.realm=c.realm AND w.closed_at IS NULL)
    );
$$;
REVOKE ALL ON FUNCTION recovery_authority.valid_startup_preparation(text,uuid,uuid,text,text) FROM PUBLIC;

-- Independent owner rechecks measured candidate and report before issuance.
-- No reissue after expiry or uncertainty; a separate reconciliation is required.
CREATE FUNCTION recovery_authority.issue_startup_intent(
    p_realm text,p_hold uuid,p_handoff uuid,p_intent uuid,p_candidate text,p_evidence text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE issued timestamptz; deadline timestamptz;
BEGIN
    IF p_intent IS NULL OR p_intent='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND OR recovery_authority.valid_startup_preparation(p_realm,p_hold,p_handoff,p_candidate,p_evidence) IS DISTINCT FROM true THEN RETURN false; END IF;
    issued:=clock_timestamp();
    SELECT least(issued+interval '2 minutes',a.expires_at) INTO deadline
      FROM recovery_authority.cutover_preparation c JOIN recovery_authority.activation_review a ON a.realm=c.realm AND a.generation=c.review_generation
      WHERE c.realm=p_realm AND c.handoff_id=p_handoff;
    IF deadline IS NULL OR deadline<=issued THEN RETURN false; END IF;
    INSERT INTO recovery_authority.startup_intent(realm,handoff_id,intent_id,candidate_sha256,issued_at,expires_at)
      VALUES(p_realm,p_handoff,p_intent,p_candidate,issued,deadline) ON CONFLICT DO NOTHING;
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.issue_startup_intent(text,uuid,uuid,uuid,text,text) FROM PUBLIC;

-- Only the prepared successor LOGIN can claim the exact intent. Both holds
-- remain active and ordinary begin/open/complete semantics are unchanged.
CREATE FUNCTION recovery_authority.claim_startup_intent(
    p_realm text,p_hold uuid,p_handoff uuid,p_intent uuid,p_candidate text,p_evidence text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND OR recovery_authority.valid_startup_preparation(p_realm,p_hold,p_handoff,p_candidate,p_evidence) IS DISTINCT FROM true
       OR recovery_authority.runtime_login_allowed(p_realm) IS DISTINCT FROM true THEN RETURN false; END IF;
    UPDATE recovery_authority.startup_intent SET claimed_at=clock_timestamp()
      WHERE realm=p_realm AND handoff_id=p_handoff AND intent_id=p_intent
        AND candidate_sha256=p_candidate AND claimed_at IS NULL AND expires_at>clock_timestamp();
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.claim_startup_intent(text,uuid,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION recovery_authority.claim_startup_intent(text,uuid,uuid,uuid,text,text) TO mystic_recovery_mutator;
COMMIT;
-- No release, no runtime admission, no quarantine removal. Not deployable.
