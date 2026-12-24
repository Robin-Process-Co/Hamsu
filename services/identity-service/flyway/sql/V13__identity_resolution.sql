-- Identity resolution (Decision D-172). Forward-only, additive, and inactive: no route or job
-- writes these tables, and no row is created here.
--
-- One reviewer proposes, another decides. An approved decision may add one mapping from a recorded
-- id to the party that is canonical. Nothing is rewritten: old ids, parties, evidence, accounts,
-- access and other services' records stay as they are.

CREATE TABLE identity_resolution_case (
  identity_resolution_case_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  -- Why somebody looks at it. A signal is never evidence.
  signal TEXT NOT NULL CHECK (signal IN (
    'identifier_conflict', 'conflicting_evidence', 'unrelated_documents', 'several_accounts', 'similar_details', 'pre_contract_id')),
  first_subject_id UUID NOT NULL,
  second_subject_id UUID NULL,
  opened_by TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE identity_resolution_proposal (
  identity_resolution_proposal_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_resolution_case_id UUID NOT NULL REFERENCES identity_resolution_case(identity_resolution_case_id),
  -- 'separate': the subjects stay distinct and nothing is mapped.
  outcome TEXT NOT NULL CHECK (outcome IN ('party_join', 'pre_contract_id', 'separate')),
  recorded_id UUID NULL,
  canonical_party_id UUID NULL REFERENCES trading_party(trading_party_id),
  evidence_case_id UUID NOT NULL REFERENCES verification_case(verification_case_id),
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  proposed_by TEXT NOT NULL,
  proposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT identity_resolution_target_check CHECK (
    CASE WHEN outcome = 'separate' THEN recorded_id IS NULL AND canonical_party_id IS NULL
      ELSE recorded_id IS NOT NULL AND canonical_party_id IS NOT NULL AND recorded_id <> canonical_party_id END),
  CONSTRAINT identity_resolution_proposer_uq UNIQUE (identity_resolution_proposal_id, proposed_by),
  CONSTRAINT identity_resolution_mapping_uq UNIQUE (identity_resolution_proposal_id, outcome, recorded_id, canonical_party_id)
);

CREATE TABLE identity_resolution_decision (
  identity_resolution_proposal_id UUID PRIMARY KEY,
  proposed_by TEXT NOT NULL,
  approved BOOLEAN NOT NULL,
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  decided_by TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (identity_resolution_proposal_id, proposed_by)
    REFERENCES identity_resolution_proposal (identity_resolution_proposal_id, proposed_by),
  CONSTRAINT identity_resolution_second_person_check CHECK (decided_by <> proposed_by),
  CONSTRAINT identity_resolution_approved_uq UNIQUE (identity_resolution_proposal_id, approved)
);

-- One recorded id has at most one mapping, and the mapping's id is the audit reference that other
-- services keep. The columns must equal the approved proposal.
CREATE TABLE trading_party_mapping (
  recorded_id UUID PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('party_join', 'pre_contract_id')),
  canonical_party_id UUID NOT NULL,
  mapping_id UUID NOT NULL UNIQUE,
  approved BOOLEAN NOT NULL DEFAULT TRUE CHECK (approved),
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (mapping_id, kind, recorded_id, canonical_party_id)
    REFERENCES identity_resolution_proposal (identity_resolution_proposal_id, outcome, recorded_id, canonical_party_id),
  FOREIGN KEY (mapping_id, approved)
    REFERENCES identity_resolution_decision (identity_resolution_proposal_id, approved)
);
CREATE INDEX trading_party_mapping_canonical_idx ON trading_party_mapping (canonical_party_id);

-- A mapping may only point to a party that is itself not mapped. With one writer at a time no
-- cycle can form: a cycle would need the target to lead back to the recorded id.
CREATE FUNCTION trading_party_mapping_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_type TEXT;
  source_type TEXT;
  source_party UUID;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('trading_party_mapping'));
  IF EXISTS (SELECT 1 FROM trading_party_mapping WHERE recorded_id = NEW.canonical_party_id) THEN
    RAISE EXCEPTION 'the target party is not canonical' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT party_type INTO target_type FROM trading_party WHERE trading_party_id = NEW.canonical_party_id;
  IF NEW.kind = 'party_join' THEN
    SELECT party_type INTO source_type FROM trading_party WHERE trading_party_id = NEW.recorded_id;
  ELSE
    SELECT 'legal_entity', trading_party_id INTO source_type, source_party
      FROM organization WHERE organization_id = NEW.recorded_id;
    IF NOT FOUND THEN
      SELECT 'natural_person', trading_party_id INTO source_type, source_party
        FROM user_account WHERE user_account_id = NEW.recorded_id AND account_category <> 'legal_entity_operator';
    END IF;
    -- A record that has its own party cannot be mapped to a different one.
    IF source_party IS NOT NULL AND source_party <> NEW.canonical_party_id THEN
      RAISE EXCEPTION 'the record belongs to another party' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF source_type IS DISTINCT FROM target_type THEN
    RAISE EXCEPTION 'the recorded id is unknown or of another party type' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trading_party_mapping_guard BEFORE INSERT ON trading_party_mapping
  FOR EACH ROW EXECUTE FUNCTION trading_party_mapping_guard();

CREATE TRIGGER identity_resolution_case_immutable BEFORE UPDATE OR DELETE ON identity_resolution_case
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();
CREATE TRIGGER identity_resolution_proposal_immutable BEFORE UPDATE OR DELETE ON identity_resolution_proposal
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();
CREATE TRIGGER identity_resolution_decision_immutable BEFORE UPDATE OR DELETE ON identity_resolution_decision
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();
CREATE TRIGGER trading_party_mapping_immutable BEFORE UPDATE OR DELETE ON trading_party_mapping
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();
