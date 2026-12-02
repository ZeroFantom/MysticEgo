-- Independent authority only, after activation-review and runtime-window migrations.
-- A persistent offline reservation, NOT permission to start any restored service.
BEGIN;
SET LOCAL ROLE mystic_recovery_owner;
CREATE TABLE recovery_authority.activation_handoff(
    realm text NOT NULL,
    review_generation bigint NOT NULL,
    handoff_id uuid NOT NULL UNIQUE CHECK(handoff_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    abandoned_at timestamptz NULL,
    PRIMARY KEY(realm,review_generation),
    FOREIGN KEY(realm,review_generation) REFERENCES recovery_authority.activation_review(realm,generation),
    FOREIGN KEY(realm,handoff_id) REFERENCES recovery_authority.pending_mutation(realm,operation_id));
CREATE UNIQUE INDEX activation_handoff_one_active ON recovery_authority.activation_handoff(realm)
    WHERE abandoned_at IS NULL;
REVOKE ALL ON recovery_authority.activation_handoff FROM PUBLIC;

-- Serialize normal mutation/startup admission and handoff on the same realm row.
CREATE OR REPLACE FUNCTION recovery_authority.begin_mutation(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF p_operation IS NULL OR p_operation='00000000-0000-0000-0000-000000000000'::uuid THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
        THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
        VALUES(p_realm,p_operation) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
CREATE OR REPLACE FUNCTION recovery_authority.complete_mutation(p_realm text,p_operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.runtime_window WHERE realm=p_realm AND window_id=p_operation)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND handoff_id=p_operation)
       THEN RETURN false; END IF;
    UPDATE recovery_authority.pending_mutation SET completed=true
        WHERE realm=p_realm AND operation_id=p_operation AND NOT completed;
    RETURN FOUND;
END
$$;
-- Coordinator must remeasure the approved candidate while offline. The claimed
-- review has not expired, the generation is still current, all windows/mutations
-- are resolved, and the handoff is tied to exactly the same review/target/digest.
CREATE FUNCTION recovery_authority.reserve_activation_handoff(
    p_realm text,p_generation bigint,p_envelope text,p_challenge text,p_candidate text,
    p_target uuid,p_review uuid,p_handoff uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF p_handoff IS NULL OR p_handoff='00000000-0000-0000-0000-000000000000'::uuid
       OR p_generation IS NULL OR p_generation>=9223372036854775807 THEN RETURN false; END IF;
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm AND generation=p_generation
        AND envelope_sha256=p_envelope FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS(SELECT 1 FROM recovery_authority.pending_mutation WHERE realm=p_realm AND NOT completed)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND abandoned_at IS NULL)
       OR NOT EXISTS(SELECT 1 FROM recovery_authority.activation_review
        WHERE realm=p_realm AND generation=p_generation AND envelope_sha256=p_envelope AND challenge=p_challenge
          AND candidate_sha256=p_candidate AND target_id=p_target AND review_id=p_review
          AND claimed_at IS NOT NULL AND expires_at>clock_timestamp())
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE realm=p_realm AND review_generation=p_generation)
       OR EXISTS(SELECT 1 FROM recovery_authority.activation_handoff WHERE handoff_id=p_handoff)
       THEN RETURN false; END IF;
    INSERT INTO recovery_authority.pending_mutation(realm,operation_id)
      VALUES(p_realm,p_handoff) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO recovery_authority.activation_handoff(realm,review_generation,handoff_id)
      VALUES(p_realm,p_generation,p_handoff);
    -- Burn the reviewed generation before granting the durable reservation.
    UPDATE recovery_authority.realm_state SET generation=generation+1,envelope_sha256=NULL WHERE realm=p_realm;
    RETURN true;
END
$$;
REVOKE ALL ON FUNCTION recovery_authority.reserve_activation_handoff(text,bigint,text,text,text,uuid,uuid,uuid) FROM PUBLIC;

-- Offline owner alone can abandon an exact reservation after independently
-- verifying that no handoff process/writer is running. Never restore old digest.
-- No automatic expiry/unlock; an uncertain result requires investigation.
CREATE FUNCTION recovery_authority.abandon_activation_handoff(p_realm text,p_handoff uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM 1 FROM recovery_authority.realm_state WHERE realm=p_realm FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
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
-- Explicitly grant reserve_activation_handoff EXECUTE to the dedicated coordinator.
-- No Auth role may reserve/abandon; no function enables runtime activation.
