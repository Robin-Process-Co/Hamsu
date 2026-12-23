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
END $$;
SELECT 'upgrade verified' AS result;
