-- Additive, independent authority only. Not a runtime activation mechanism.
-- Run after recovery-authority-runtime-window.sql under the trusted administrator.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.activation_review(
    realm text NOT NULL REFERENCES recovery_authority.realm_state(realm),
    generation bigint NOT NULL CHECK(generation>0),
    envelope_sha256 text NOT NULL CHECK(envelope_sha256 ~ '^[0-9A-F]{64}$'),
    challenge text NOT NULL CHECK(challenge ~ '^[0-9A-F]{64}$'),
    candidate_sha256 text NOT NULL CHECK(candidate_sha256 ~ '^[0-9A-F]{64}$'),
    target_id uuid NOT NULL CHECK(target_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    review_id uuid NOT NULL UNIQUE CHECK(review_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    approved_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    claimed_at timestamptz NULL,
    PRIMARY KEY(realm,generation),
    FOREIGN KEY(realm,challenge) REFERENCES recovery_authority.consumed_challenge(realm,challenge));
REVOKE ALL ON recovery_authority.activation_review FROM PUBLIC;

-- The offline owner must independently verify a successful quarantine inspection,
-- exact candidate manifest digest, destination and writer isolation before calling.
-- A consumed challenge alone does not establish successful decryption or safety.
CREATE FUNCTION recovery_authority.approve_activation_review(
    p_realm text,p_generation bigint,p_envelope text,p_challenge text,
    p_candidate text,p_target uuid,p_review uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE issued timestamptz;
BEGIN
    IF p_generation IS NULL OR p_generation<=0 OR
       p_envelope IS NULL OR p_envelope !~ '^[0-9A-F]{64}$' OR
       p_challenge IS NULL OR p_challenge !~ '^[0-9A-F]{64}$' OR
       p_candidate IS NULL OR p_candidate !~ '^[0-9A-F]{64}$' OR
       p_target IS NULL OR p_target='00000000-0000-0000-0000-000000000000'::uuid OR
       p_review IS NULL OR p_review='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state
        WHERE realm=p_realm AND generation=p_generation AND envelope_sha256=p_envelope FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.consumed_challenge
           WHERE realm=p_realm AND challenge=p_challenge AND generation=p_generation)
       THEN RETURN false; END IF;
    issued:=clock_timestamp();
    INSERT INTO recovery_authority.activation_review(realm,generation,envelope_sha256,challenge,candidate_sha256,target_id,review_id,approved_at,expires_at)
      VALUES(p_realm,p_generation,p_envelope,p_challenge,p_candidate,p_target,p_review,issued,issued+interval '5 minutes')
      ON CONFLICT DO NOTHING;
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.approve_activation_review(text,bigint,text,text,text,uuid,uuid) FROM PUBLIC;

-- Separate trusted coordinator LOGIN, explicitly granted EXECUTE only.
-- Claim is an auditable single-use review receipt, NOT a startup lease or permission
-- to remove the quarantine marker. Current generation may change immediately after.
CREATE FUNCTION recovery_authority.claim_activation_review(
    p_realm text,p_generation bigint,p_envelope text,p_challenge text,
    p_candidate text,p_target uuid,p_review uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state
        WHERE realm=p_realm AND generation=p_generation AND envelope_sha256=p_envelope FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.activation_review SET claimed_at=clock_timestamp()
      WHERE realm=p_realm AND generation=p_generation AND envelope_sha256=p_envelope
        AND challenge=p_challenge AND candidate_sha256=p_candidate AND target_id=p_target AND review_id=p_review
        AND claimed_at IS NULL AND expires_at>clock_timestamp();
    RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.claim_activation_review(text,bigint,text,text,text,uuid,uuid) FROM PUBLIC;
COMMIT;
-- Grant USAGE on recovery_authority and EXECUTE on claim_activation_review to a
-- dedicated coordinator only. Never grant to Auth, publisher, attester or ordinary restore consumer.
