-- Decision D-281: the platform fee of an allocation released before its invoice is issued
-- depends on the cause of the release. A decline or an expiry alone establishes no fault, so
-- every released allocation starts without a cause, which reads as undetermined.
--
-- The cause is recorded by an administrator (the Super Admin; no verified system fact exists
-- yet, so no other source is accepted). Rows are only added: a later record replaces an earlier
-- one as the cause in force, and the earlier one stays as history.
CREATE TABLE allocation_release_cause (
  cause_seq          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cause_id           UUID NOT NULL UNIQUE,
  allocation_id      UUID NOT NULL REFERENCES allocation (allocation_id),
  cause              TEXT NOT NULL CHECK (cause IN ('participant', 'platform', 'organizer', 'outside', 'undetermined')),
  source             TEXT NOT NULL CHECK (source = 'administrator'),
  reason             TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 2000),
  evidence_reference TEXT NULL CHECK (length(btrim(evidence_reference)) BETWEEN 1 AND 500),
  actor_id           TEXT NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
  session_id         TEXT NULL CHECK (length(session_id) BETWEEN 1 AND 200),
  client_id          TEXT NULL CHECK (length(client_id) BETWEEN 1 AND 200),
  token_id           TEXT NULL CHECK (length(token_id) BETWEEN 1 AND 200),
  recorded_at        TIMESTAMPTZ NOT NULL,
  -- A decided cause names the evidence it rests on (D-281 item 4).
  CHECK (cause = 'undetermined' OR evidence_reference IS NOT NULL)
);
CREATE INDEX allocation_release_cause_allocation_idx ON allocation_release_cause (allocation_id, cause_seq DESC);

-- The participant's obligation of a released allocation, closed without an invoice because the
-- cause in force lies outside the participant (D-281 item 3). This is not a void: no invoice
-- existed. Final: a closed obligation never takes an invoice and its cause is not recorded anew.
CREATE TABLE invoice_obligation_closure (
  obligation_id UUID PRIMARY KEY REFERENCES invoice_obligation (obligation_id),
  cause_id      UUID NOT NULL REFERENCES allocation_release_cause (cause_id),
  actor_id      TEXT NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
  closed_at     TIMESTAMPTZ NOT NULL
);

-- Guards, in the manner of V11 and V13: they run with the caller's own rights.
CREATE FUNCTION allocation_release_cause_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  current_status TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'the record of a release cause cannot be changed or removed' USING ERRCODE = 'P0001';
  END IF;
  -- The allocation row is locked, so a cause and a change of the allocation do not overlap.
  SELECT status INTO current_status FROM allocation WHERE allocation_id = NEW.allocation_id FOR UPDATE;
  IF current_status IS DISTINCT FROM 'released' THEN
    RAISE EXCEPTION 'a release cause is recorded for a released allocation only (%)', NEW.allocation_id USING ERRCODE = 'P0001';
  END IF;
  -- Once the participant's obligation is invoiced or closed, the cause is final (D-281 item 5).
  IF EXISTS (
       SELECT 1 FROM invoice_obligation o
        WHERE o.allocation_id = NEW.allocation_id AND o.liable_side = 'winning_participant'
          AND (o.invoice_id IS NOT NULL OR EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id))) THEN
    RAISE EXCEPTION 'the release cause of this allocation is final (%)', NEW.allocation_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER allocation_release_cause_insert_trg BEFORE INSERT ON allocation_release_cause
  FOR EACH ROW EXECUTE FUNCTION allocation_release_cause_guard();
CREATE TRIGGER allocation_release_cause_change_trg BEFORE UPDATE OR DELETE ON allocation_release_cause
  FOR EACH ROW EXECUTE FUNCTION allocation_release_cause_guard();
CREATE TRIGGER allocation_release_cause_no_truncate BEFORE TRUNCATE ON allocation_release_cause
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();

CREATE FUNCTION invoice_obligation_closure_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  obligation invoice_obligation%ROWTYPE;
  in_force   allocation_release_cause%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'the closure of an invoice obligation cannot be changed or removed' USING ERRCODE = 'P0001';
  END IF;
  -- The allocation row first, as the recording of a cause does: a closure and a new cause then
  -- wait for each other, so a closure never rests on a cause that is being replaced. Then the
  -- obligation row, so a closure and the setting of its invoice do not overlap.
  PERFORM 1 FROM allocation
    WHERE allocation_id = (SELECT allocation_id FROM invoice_obligation WHERE obligation_id = NEW.obligation_id)
    FOR UPDATE;
  SELECT * INTO obligation FROM invoice_obligation WHERE obligation_id = NEW.obligation_id FOR UPDATE;
  IF obligation.liable_side IS DISTINCT FROM 'winning_participant' THEN
    RAISE EXCEPTION 'only the participant''s obligation is closed by a release cause (%)', NEW.obligation_id USING ERRCODE = 'P0001';
  END IF;
  IF obligation.invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'an invoiced obligation is not closed (%)', NEW.obligation_id USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO in_force FROM allocation_release_cause
   WHERE allocation_id = obligation.allocation_id ORDER BY cause_seq DESC LIMIT 1;
  IF in_force.cause_id IS DISTINCT FROM NEW.cause_id OR in_force.cause NOT IN ('platform', 'organizer', 'outside') THEN
    RAISE EXCEPTION 'an obligation is closed only by the cause in force of its allocation, and only when that cause lies outside the participant (%)', NEW.obligation_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invoice_obligation_closure_insert_trg BEFORE INSERT ON invoice_obligation_closure
  FOR EACH ROW EXECUTE FUNCTION invoice_obligation_closure_guard();
CREATE TRIGGER invoice_obligation_closure_change_trg BEFORE UPDATE OR DELETE ON invoice_obligation_closure
  FOR EACH ROW EXECUTE FUNCTION invoice_obligation_closure_guard();
CREATE TRIGGER invoice_obligation_closure_no_truncate BEFORE TRUNCATE ON invoice_obligation_closure
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();

-- A closed obligation never takes an invoice. The participant's obligation of a released
-- allocation takes one only when the cause in force is the participant's (D-281 items 2 and 4);
-- the organizer's obligation of a released allocation takes none until its rule is decided.
CREATE FUNCTION invoice_obligation_release_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  current_status TEXT;
  cause_in_force TEXT;
BEGIN
  IF NEW.invoice_id IS NULL OR OLD.invoice_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = NEW.obligation_id) THEN
    RAISE EXCEPTION 'a closed obligation takes no invoice (%)', NEW.obligation_id USING ERRCODE = 'P0001';
  END IF;
  -- Whoever sets an invoice locks the allocation row before the obligation, as the recording of
  -- a cause does; the lock here then only repeats it and the two cannot wait for each other.
  SELECT status INTO current_status FROM allocation WHERE allocation_id = NEW.allocation_id FOR SHARE;
  IF current_status = 'released' THEN
    IF NEW.liable_side <> 'winning_participant' THEN
      RAISE EXCEPTION 'the organizer''s obligation of a released allocation takes no invoice until its rule is decided (%)', NEW.obligation_id USING ERRCODE = 'P0001';
    END IF;
    SELECT cause INTO cause_in_force FROM allocation_release_cause
     WHERE allocation_id = NEW.allocation_id ORDER BY cause_seq DESC LIMIT 1;
    IF cause_in_force IS DISTINCT FROM 'participant' THEN
      RAISE EXCEPTION 'the obligation of a released allocation takes an invoice only when the recorded cause is the participant''s (%)', NEW.obligation_id USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invoice_obligation_release_trg BEFORE UPDATE ON invoice_obligation
  FOR EACH ROW EXECUTE FUNCTION invoice_obligation_release_guard();
