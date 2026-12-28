-- TD-019, TD-023, D-232, D-241, D-253: the cause of a cancellation, and the publication quota
-- given back for a platform-caused one.
--
-- Nothing existing is rewritten. A cancellation recorded before this migration reads `unrecorded`
-- for both new columns; an opportunity approved before it has no quota-use row and therefore
-- nothing that could be given back.

-- 1. The cause, and what happened to the organizer's publication quota, stated by every new cancellation.
ALTER TABLE opportunity_cancellation
  ADD COLUMN cause TEXT NOT NULL DEFAULT 'unrecorded'
    CHECK (cause IN ('unrecorded', 'organizer', 'platform_failure', 'platform_maintenance', 'verification_error',
                     'identity_revocation', 'passport_expiry', 'other')),
  ADD COLUMN quota_restoration TEXT NOT NULL DEFAULT 'unrecorded'
    CHECK (quota_restoration IN ('unrecorded', 'restored', 'not_eligible', 'day_ended', 'not_consumed')),
  -- Whether the platform had recorded, on this opportunity, a start it refused for a reason of its
  -- own. Kept apart from the cause: an organizer's own cancellation of such an opportunity is still
  -- the organizer's (D-024), and what follows from the record is an open owner question (OD-075).
  -- NULL only for rows from before this migration.
  ADD COLUMN platform_failure_recorded BOOLEAN NULL;
-- The defaults served the existing rows only: from here on a cancellation names both itself.
ALTER TABLE opportunity_cancellation ALTER COLUMN cause DROP DEFAULT;
ALTER TABLE opportunity_cancellation ALTER COLUMN quota_restoration DROP DEFAULT;
ALTER TABLE opportunity_cancellation
  ADD CONSTRAINT opportunity_cancellation_restoration_cause_chk CHECK (
    -- D-241 items 1 and 2: only the three platform-side grounds give quota back.
    quota_restoration <> 'restored' OR cause IN ('platform_failure', 'platform_maintenance', 'verification_error')
  ),
  ADD CONSTRAINT opportunity_cancellation_penalty_cause_chk CHECK (
    -- D-241 item 3, TD-019: a penalty and the self-cancel count belong to the organizer's own cancellation only.
    cause IN ('organizer', 'unrecorded') OR (NOT counts_toward_self_cancel AND penalty_points IS NULL)
  );

CREATE FUNCTION opportunity_cancellation_cause_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.cause = 'unrecorded' OR NEW.quota_restoration = 'unrecorded' OR NEW.platform_failure_recorded IS NULL THEN
    RAISE EXCEPTION 'a cancellation states its cause, its quota outcome and whether a platform failure was recorded' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER opportunity_cancellation_cause_trg
  BEFORE INSERT ON opportunity_cancellation
  FOR EACH ROW EXECUTE FUNCTION opportunity_cancellation_cause_guard();

-- 2. Which platform day an approval counted on (D-020 / D-051). One row per opportunity that consumed quota.
CREATE TABLE publication_quota_use (
  opportunity_id     UUID PRIMARY KEY REFERENCES opportunity (opportunity_id),
  organizer_party_id UUID NOT NULL,
  platform_day       DATE NOT NULL,
  used_at            TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (organizer_party_id, platform_day) REFERENCES organizer_publication_day (organizer_party_id, platform_day)
);
CREATE TRIGGER publication_quota_use_append_only
  BEFORE UPDATE OR DELETE ON publication_quota_use
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- 3. The quota given back: at most once per opportunity (D-241 item 7, D-253 item 4), by its own
--    cancellation, and only when that cancellation says so.
CREATE TABLE publication_quota_restoration (
  opportunity_id  UUID PRIMARY KEY REFERENCES publication_quota_use (opportunity_id),
  cancellation_id UUID NOT NULL UNIQUE REFERENCES opportunity_cancellation (cancellation_id),
  cause           TEXT NOT NULL CHECK (cause IN ('platform_failure', 'platform_maintenance', 'verification_error')),
  platform_day    DATE NOT NULL,
  restored_at     TIMESTAMPTZ NOT NULL
);

-- The row and the counter move together: the counter of the day the approval counted on goes
-- down by one here and nowhere else. Whether that day is still the current platform day
-- (D-253) is decided by the service, which holds the platform time zone; it locks the counter
-- row first, as an approval does.
CREATE FUNCTION publication_quota_restoration_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  used publication_quota_use%ROWTYPE;
  cancelled opportunity_cancellation%ROWTYPE;
BEGIN
  SELECT * INTO used FROM publication_quota_use WHERE opportunity_id = NEW.opportunity_id;
  SELECT * INTO cancelled FROM opportunity_cancellation WHERE cancellation_id = NEW.cancellation_id;
  IF used.opportunity_id IS NULL OR cancelled.cancellation_id IS NULL
     OR cancelled.opportunity_id <> NEW.opportunity_id
     OR cancelled.cause <> NEW.cause
     OR cancelled.quota_restoration <> 'restored'
     OR used.platform_day <> NEW.platform_day THEN
    RAISE EXCEPTION 'a quota restoration belongs to the cancellation of its opportunity and to the day its approval counted on'
      USING ERRCODE = 'P0001';
  END IF;
  UPDATE organizer_publication_day SET published_count = published_count - 1
   WHERE organizer_party_id = used.organizer_party_id AND platform_day = used.platform_day;
  RETURN NEW;
END;
$$;
CREATE TRIGGER publication_quota_restoration_trg
  BEFORE INSERT ON publication_quota_restoration
  FOR EACH ROW EXECUTE FUNCTION publication_quota_restoration_guard();
CREATE TRIGGER publication_quota_restoration_append_only
  BEFORE UPDATE OR DELETE ON publication_quota_restoration
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
