-- Decision D-291: the organizer and each selected participant confirm an announced result with a
-- one-time code; when both confirmations of an allocation exist it is established. Forward-only and
-- additive: no existing row is read or changed, and nothing is recorded by this migration.
--
-- A `confirmed_at` written before this migration has no record in `result_confirmation` and does
-- not count as a confirmation under D-291: the service reads confirmations from the records only.
--
-- `allocation.confirmed_at` stays the time of the selected participant's confirmation. The stored
-- status `finalized` keeps its name and means "established" from here on.
ALTER TABLE allocation
  ADD COLUMN organizer_confirmed_at         TIMESTAMPTZ NULL,
  -- Time of the disclosure that established the transaction. Null for rows finalized before D-291.
  ADD COLUMN established_at                 TIMESTAMPTZ NULL,
  -- The organizer did not confirm inside the window: referred to the administrator, never released by the system.
  ADD COLUMN confirmation_suspended_at      TIMESTAMPTZ NULL,
  -- The window is not running because the confirmation code cannot be asked for (the feature is
  -- closed). Nothing lapses and nothing is suspended while this is set; a full new window starts
  -- when the code can be asked for again.
  ADD COLUMN confirmation_window_held_at    TIMESTAMPTZ NULL,
  -- Both sides confirmed, and an account that confirmed no longer acts for its party: the
  -- establishment waits and the case is referred to the administrator. No lapse, no charge.
  ADD COLUMN establishment_referred_at      TIMESTAMPTZ NULL,
  -- Identity's own reason name for that account at the referral; a name, never a person's data.
  ADD COLUMN establishment_referral_reason  TEXT NULL CHECK (establishment_referral_reason ~ '^[A-Z_]{3,64}$'),
  ADD COLUMN confirmation_suspension_reason TEXT NULL
    CHECK (confirmation_suspension_reason IN ('organizer_not_confirmed', 'both_not_confirmed')),
  ADD CONSTRAINT allocation_suspension_check
    CHECK ((confirmation_suspended_at IS NULL) = (confirmation_suspension_reason IS NULL)),
  ADD CONSTRAINT allocation_established_check
    CHECK (established_at IS NULL OR (confirmed_at IS NOT NULL AND organizer_confirmed_at IS NOT NULL));

-- The exact allocations one code of the organizer covers. A set is never changed: a different list
-- is the next version.
CREATE TABLE result_confirmation_set (
  set_id         UUID PRIMARY KEY,
  opportunity_id UUID NOT NULL REFERENCES competition_lock (opportunity_id),
  set_version    INT NOT NULL CHECK (set_version > 0),
  digest         TEXT NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  created_at     TIMESTAMPTZ NOT NULL,
  UNIQUE (opportunity_id, set_version)
);

CREATE TABLE result_confirmation_set_member (
  set_id               UUID NOT NULL REFERENCES result_confirmation_set (set_id),
  allocation_id        UUID NOT NULL REFERENCES allocation (allocation_id),
  participant_party_id UUID NOT NULL,
  accepted_quantity    NUMERIC NOT NULL,
  unit_price           NUMERIC NOT NULL,
  PRIMARY KEY (set_id, allocation_id)
);
CREATE INDEX result_confirmation_set_member_allocation_idx ON result_confirmation_set_member (allocation_id);

-- One confirmation of one side of one allocation, as identity verified it. No code and no mobile
-- number is stored. `confirmation_id` is the id identity knows: the set for the organizer, the
-- allocation for the participant.
CREATE TABLE result_confirmation (
  allocation_id   UUID NOT NULL REFERENCES allocation (allocation_id),
  side            TEXT NOT NULL CHECK (side IN ('organizer', 'participant')),
  confirmation_id UUID NOT NULL,
  party_id        UUID NOT NULL,
  account_id      TEXT NOT NULL,
  -- Null when the lapse job recorded what identity had verified.
  request_id      TEXT NULL,
  verified_at     TIMESTAMPTZ NOT NULL,
  evidence_id     TEXT NULL,
  authority_id    TEXT NULL,
  recorded_at     TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (allocation_id, side)
);
CREATE INDEX result_confirmation_confirmation_idx ON result_confirmation (confirmation_id);

-- Evidence only grows: sets, their members and confirmations are never changed or removed.
CREATE FUNCTION result_confirmation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the record of a result confirmation cannot be changed or removed' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER result_confirmation_guard_trg BEFORE UPDATE OR DELETE ON result_confirmation
  FOR EACH ROW EXECUTE FUNCTION result_confirmation_guard();
CREATE TRIGGER result_confirmation_set_guard_trg BEFORE UPDATE OR DELETE ON result_confirmation_set
  FOR EACH ROW EXECUTE FUNCTION result_confirmation_guard();
CREATE TRIGGER result_confirmation_set_member_guard_trg BEFORE UPDATE OR DELETE ON result_confirmation_set_member
  FOR EACH ROW EXECUTE FUNCTION result_confirmation_guard();
