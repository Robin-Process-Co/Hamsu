-- Review of a result confirmation that ended in silence (Decision D-323).
--
-- A case is opened when an allocation is suspended at the ordinary end of its confirmation window:
-- the organizer alone was silent, or both parties were. The suspension is the moment its notice is
-- published, and the case is resolved at the latest `limit_hours` after it. That limit is taken from
-- the published configuration at the opening and never moves by a late review.
--
-- Nothing stored before this migration is changed, and it switches nothing on. An allocation that
-- was suspended before it has no case.

CREATE TABLE confirmation_review (
  allocation_id      UUID PRIMARY KEY REFERENCES allocation (allocation_id),
  opportunity_id     UUID NOT NULL,
  opening_reason     TEXT NOT NULL CHECK (opening_reason IN ('organizer_not_confirmed', 'both_not_confirmed')),
  opened_at          TIMESTAMPTZ NOT NULL,
  -- The published value in force at the opening, and the version it came from. 48 is the limit of the decision.
  limit_hours        INTEGER NOT NULL CHECK (limit_hours BETWEEN 1 AND 48),
  limit_at           TIMESTAMPTZ NOT NULL CHECK (limit_at > opened_at),
  config_version_id  TEXT NOT NULL,
  -- One extension, by at most 24 hours, never past the limit.
  extended_at        TIMESTAMPTZ NULL,
  extended_by        TEXT NULL,
  extension_hours    INTEGER NULL CHECK (extension_hours BETWEEN 1 AND 24),
  extension_ends_at  TIMESTAMPTZ NULL,
  -- Set when the limit arrived while the allocation was still unresolved.
  limit_passed_at    TIMESTAMPTZ NULL,
  CHECK ((extended_at IS NULL) = (extended_by IS NULL) AND (extended_at IS NULL) = (extension_hours IS NULL)
     AND (extended_at IS NULL) = (extension_ends_at IS NULL)),
  CHECK (extension_ends_at IS NULL OR (extension_ends_at > extended_at AND extension_ends_at <= limit_at))
);
CREATE INDEX confirmation_review_limit_idx ON confirmation_review (limit_at);

CREATE FUNCTION confirmation_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a review case is never removed' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.allocation_id, NEW.opportunity_id, NEW.opening_reason, NEW.opened_at, NEW.limit_hours, NEW.limit_at, NEW.config_version_id)
     IS DISTINCT FROM (OLD.allocation_id, OLD.opportunity_id, OLD.opening_reason, OLD.opened_at, OLD.limit_hours, OLD.limit_at, OLD.config_version_id) THEN
    RAISE EXCEPTION 'the opening and the limit of a review case cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.extended_at IS NOT NULL AND (NEW.extended_at, NEW.extended_by, NEW.extension_hours, NEW.extension_ends_at)
     IS DISTINCT FROM (OLD.extended_at, OLD.extended_by, OLD.extension_hours, OLD.extension_ends_at) THEN
    RAISE EXCEPTION 'a review case is extended once' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.limit_passed_at IS NOT NULL AND NEW.limit_passed_at IS DISTINCT FROM OLD.limit_passed_at THEN
    RAISE EXCEPTION 'the passing of the limit is recorded once' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER confirmation_review_guard_trg BEFORE UPDATE OR DELETE ON confirmation_review
  FOR EACH ROW EXECUTE FUNCTION confirmation_review_guard();

-- What happened in a case, in order. It only grows.
CREATE TABLE confirmation_review_step (
  step_id        UUID PRIMARY KEY,
  -- The order of the record; two steps may carry the same time.
  step_no        BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  allocation_id  UUID NOT NULL REFERENCES confirmation_review (allocation_id),
  step           TEXT NOT NULL CHECK (step IN ('opened', 'noted', 'extended', 'returned', 'limit_passed')),
  -- The operator of the verified token, or 'system'.
  actor_id       TEXT NOT NULL,
  note           TEXT NULL CHECK (note IS NULL OR length(note) BETWEEN 3 AND 2000),
  detail         JSONB NULL,
  recorded_at    TIMESTAMPTZ NOT NULL,
  CHECK ((step IN ('noted', 'extended')) = (note IS NOT NULL))
);
CREATE INDEX confirmation_review_step_idx ON confirmation_review_step (allocation_id, step_no);

CREATE FUNCTION confirmation_review_step_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the record of a review case cannot be changed or removed' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER confirmation_review_step_guard_trg BEFORE UPDATE OR DELETE ON confirmation_review_step
  FOR EACH ROW EXECUTE FUNCTION confirmation_review_step_guard();
