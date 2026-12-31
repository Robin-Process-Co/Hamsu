-- After migrating a V2 database that already holds rows: nothing recorded before the upgrade
-- may change, the display labels stay unknown (NULL, never invented), and the existing
-- competition asks no participant compliance (Decisions D-145 amendment, D-146, D-148).
DO $$
DECLARE
  c competition_opportunity%ROWTYPE;
  v offer_version%ROWTYPE;
BEGIN
  SELECT * INTO STRICT c FROM competition_opportunity WHERE opportunity_id = '0a000000-0000-4000-8000-000000000001';
  IF c.title IS NOT NULL OR c.price_unit IS NOT NULL OR c.quantity_unit IS NOT NULL THEN
    RAISE EXCEPTION 'display labels of an existing competition must stay NULL';
  END IF;
  IF c.participant_compliance_required IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'an existing competition must not start requiring participant compliance';
  END IF;
  IF c.base_price <> 1000 OR c.qcap <> 100 OR c.phase <> 'open' OR c.rule_version <> 'rules-1'
     OR c.end_time <> TIMESTAMPTZ '2026-11-04T10:00:00Z' OR c.updated_at <> TIMESTAMPTZ '2026-11-01T09:00:00Z' THEN
    RAISE EXCEPTION 'locked parameters of an existing competition changed during the upgrade';
  END IF;
  SELECT * INTO STRICT v FROM offer_version WHERE offer_version_id = '0f000000-0000-4000-8000-000000000001';
  IF v.unit_price <> 1100 OR v.quantity <> 40 OR v.submission_time <> TIMESTAMPTZ '2026-11-01T10:05:00.123Z' THEN
    RAISE EXCEPTION 'an accepted offer version changed during the upgrade';
  END IF;
  IF (SELECT count(*) FROM ranking_entry WHERE opportunity_id = c.opportunity_id AND rank_position = 1 AND score_total = 82) <> 1 THEN
    RAISE EXCEPTION 'the ranking of an existing competition changed during the upgrade';
  END IF;
  IF (SELECT count(*) FROM participant_compliance) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must not create compliance rows';
  END IF;
  -- V5 (Decision D-152): existing instructions are not held and are otherwise untouched.
  IF (SELECT count(*) FROM automatic_bid_instruction WHERE hold_reason IS NULL) <> 2 THEN
    RAISE EXCEPTION 'an existing automatic-bidding instruction must not start held';
  END IF;
  IF (SELECT count(*) FROM automatic_bid_instruction
       WHERE (instruction_id = '0a100000-0000-4000-8000-000000000001' AND status = 'active' AND enabled AND limit_price = 1500
              AND next_check_at = TIMESTAMPTZ '2026-11-01T10:06:00Z' AND updated_at = TIMESTAMPTZ '2026-11-01T10:05:30Z')
          OR (instruction_id = '0a100000-0000-4000-8000-000000000002' AND status = 'exhausted' AND NOT enabled
              AND stop_reason = 'no_first_rank_price' AND updated_at = TIMESTAMPTZ '2026-11-01T10:07:00Z')) <> 2 THEN
    RAISE EXCEPTION 'an automatic-bidding instruction changed during the upgrade';
  END IF;
  -- A hold is only possible on an active instruction.
  BEGIN
    UPDATE automatic_bid_instruction SET hold_reason = 'compliance_incomplete' WHERE instruction_id = '0a100000-0000-4000-8000-000000000002';
    RAISE EXCEPTION 'a stopped instruction accepted a hold reason';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  -- V9 (Decisions D-166 to D-169): the ledger starts empty and incomplete. No closing time,
  -- settlement, credit or history milestone is invented for rows that existed before.
  IF (SELECT count(*) FROM competition_opportunity WHERE closed_allocated_at IS NOT NULL) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must not invent a closing time';
  END IF;
  IF (SELECT count(*) FROM invoice WHERE tier_determination_id IS NOT NULL) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must not attach a tier determination to an existing invoice';
  END IF;
  IF (SELECT (SELECT count(*) FROM party_volume_entry) + (SELECT count(*) FROM invoice_settlement) + (SELECT count(*) FROM volume_correction) + (SELECT count(*) FROM invoice_status_transition)
           + (SELECT count(*) FROM party_tier_determination) + (SELECT count(*) FROM volume_ledger_milestone)) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must leave the settled-volume ledger empty and its history incomplete';
  END IF;
  -- Decision D-205: the upgrade leaves invoice issuance disabled, with no obligation and no history.
  IF (SELECT count(*) FROM invoice_issuance_control WHERE singleton AND NOT enabled) <> 1 THEN
    RAISE EXCEPTION 'the upgrade must leave invoice issuance disabled';
  END IF;
  IF (SELECT (SELECT count(*) FROM invoice_obligation) + (SELECT count(*) FROM invoice_issuance_change)) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must record no invoice obligation and no change of issuance';
  END IF;
  -- Decision D-281: the upgrade records no release cause and closes nothing.
  IF (SELECT (SELECT count(*) FROM allocation_release_cause) + (SELECT count(*) FROM invoice_obligation_closure)) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must record no release cause and close no obligation';
  END IF;
  -- Decision D-289: the upgrade records no fee debt.
  IF (SELECT (SELECT count(*) FROM fee_debt) + (SELECT count(*) FROM fee_debt_revision)) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must record no fee debt';
  END IF;
  -- Decisions D-326, D-337 (V20): the rule has one start, set by the migration; no invoice is issued,
  -- attached or changed by the upgrade.
  IF (SELECT count(*) FROM fee_rule_start WHERE rule = 'no_fee_before_disclosure' AND in_force_from <= clock_timestamp()) <> 1
     OR (SELECT count(*) FROM fee_rule_start) <> 1 THEN
    RAISE EXCEPTION 'the upgrade must record exactly one start of the no-fee-before-disclosure rule';
  END IF;
  IF (SELECT count(*) FROM invoice_obligation WHERE invoice_id IS NOT NULL) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must attach no invoice to an obligation';
  END IF;
  -- V21: the review tables exist and are empty; no stored allocation was changed into a case.
  IF (SELECT count(*) FROM confirmation_review) <> 0 OR (SELECT count(*) FROM confirmation_review_step) <> 0 THEN
    RAISE EXCEPTION 'the upgrade must open no review case';
  END IF;
END $$;
SELECT 'upgrade verified' AS result;
