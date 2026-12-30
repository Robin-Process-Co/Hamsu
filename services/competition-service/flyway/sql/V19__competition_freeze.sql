-- Freeze of an active competition whose organizer's identity verification is revoked
-- (Decisions D-238, D-242, D-243, D-254, D-256), and the deferral of the end of a competition while
-- the restriction of its organizer cannot be known. Forward-only and additive. Nothing is frozen or
-- deferred by this migration.

ALTER TABLE competition_opportunity
  -- When this service applied the freeze. Never cleared by a clearance of the organizer: only an
  -- authorized resumption ends a freeze (D-243, D-255).
  ADD COLUMN frozen_at TIMESTAMPTZ NULL,
  ADD COLUMN freeze_cause TEXT NULL CHECK (freeze_cause ~ '^[a-z][a-z_]{2,63}$'),
  -- Since when the end of the competition waits because the organizer's restriction is not known.
  -- The end time itself is never changed.
  ADD COLUMN end_deferred_at TIMESTAMPTZ NULL,
  ADD COLUMN end_deferral_reason TEXT NULL CHECK (end_deferral_reason ~ '^[a-z][a-z_]{2,63}$'),
  ADD CONSTRAINT competition_opportunity_freeze CHECK ((frozen_at IS NULL) = (freeze_cause IS NULL)),
  ADD CONSTRAINT competition_opportunity_end_deferral CHECK ((end_deferred_at IS NULL) = (end_deferral_reason IS NULL));

-- What happened to a competition because of its organizer's identity restriction, in order. Rows are
-- only ever added. No name and no identity detail: a code, the revision of identity's state and times.
CREATE TABLE competition_freeze_record (
  record_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id UUID NOT NULL REFERENCES competition_opportunity (opportunity_id),
  kind TEXT NOT NULL CHECK (kind IN ('frozen', 'cancelled_at_end', 'end_deferred', 'end_deferral_lifted')),
  reason TEXT NOT NULL CHECK (reason ~ '^[a-z][a-z_]{2,63}$'),
  -- The revision of the organizer's state in the copy that this step was taken on, when there was one.
  organizer_revision BIGINT NULL,
  -- When the cause began according to identity, when the step follows from a cause.
  cause_since TIMESTAMPTZ NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX competition_freeze_record_opportunity_idx ON competition_freeze_record (opportunity_id, record_id);

CREATE FUNCTION competition_freeze_record_is_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'competition_freeze_record is append-only';
END $$;
CREATE TRIGGER competition_freeze_record_no_change BEFORE UPDATE OR DELETE ON competition_freeze_record
  FOR EACH ROW EXECUTE FUNCTION competition_freeze_record_is_immutable();
CREATE TRIGGER competition_freeze_record_no_truncate BEFORE TRUNCATE ON competition_freeze_record
  FOR EACH STATEMENT EXECUTE FUNCTION competition_freeze_record_is_immutable();
