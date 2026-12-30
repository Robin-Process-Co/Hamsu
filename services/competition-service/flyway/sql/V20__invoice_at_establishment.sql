-- Decisions D-326 and D-337.
--
-- D-326: an invoice is created when the transaction is established, not at selection. The
-- obligation recorded with an allocation takes its invoice only once that allocation is
-- established.
--
-- D-337: no transaction fee exists before the mutual disclosure, whoever caused a release. The
-- obligation of a released allocation therefore never takes an invoice, for either side and
-- whatever cause is recorded. This replaces the rule of V14 that let the participant's obligation
-- of a released allocation take one when the recorded cause was the participant's.
--
-- Only the guard changes. No obligation, cause, closure or invoice that is stored is touched.
CREATE OR REPLACE FUNCTION invoice_obligation_release_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  current_status TEXT;
  established    TIMESTAMPTZ;
BEGIN
  IF NEW.invoice_id IS NULL OR OLD.invoice_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = NEW.obligation_id) THEN
    RAISE EXCEPTION 'a closed obligation takes no invoice (%)', NEW.obligation_id USING ERRCODE = 'P0001';
  END IF;
  -- Whoever sets an invoice locks the allocation row before the obligation, as the recording of
  -- a cause does; the lock here then only repeats it and the two cannot wait for each other.
  SELECT status, established_at INTO current_status, established FROM allocation WHERE allocation_id = NEW.allocation_id FOR SHARE;
  IF current_status = 'released' THEN
    RAISE EXCEPTION 'the obligation of a released allocation takes no invoice: no fee exists before the mutual disclosure (%)', NEW.obligation_id USING ERRCODE = 'P0001';
  END IF;
  IF current_status IS DISTINCT FROM 'finalized' OR established IS NULL THEN
    RAISE EXCEPTION 'an obligation takes its invoice only when the transaction is established (%)', NEW.obligation_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

-- From when the rule of D-337 is in force on this database. An obligation still open for an
-- allocation released before this instant was held under the earlier rule (D-281); the list of
-- released allocations marks those for review. One row, written here and never by the service.
CREATE TABLE fee_rule_start (
  rule          TEXT PRIMARY KEY CHECK (rule = 'no_fee_before_disclosure'),
  in_force_from TIMESTAMPTZ NOT NULL
);
INSERT INTO fee_rule_start (rule, in_force_from) VALUES ('no_fee_before_disclosure', clock_timestamp());
