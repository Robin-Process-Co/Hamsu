-- Internal invoice number (Decision D-180): INV-<Solar Hijri issuance year>-<annual number>.
--
-- Fail closed. This migration numbers nothing that already exists. If the invoice table holds
-- any row it stops, and because the whole migration is one transaction nothing of it remains.
-- Numbering earlier invoices is a separate step that needs its own owner approval.

-- No invoice can be created between the check below and the end of this transaction.
LOCK TABLE invoice IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  existing BIGINT;
BEGIN
  SELECT count(*) INTO existing FROM invoice;
  IF existing IS NULL THEN
    RAISE EXCEPTION 'V10 invoice numbering (D-180): the number of existing invoices could not be established; nothing was changed';
  END IF;
  IF existing <> 0 THEN
    RAISE EXCEPTION 'V10 invoice numbering (D-180): % existing invoice row(s) found. This migration numbers no existing invoice and changed nothing. The historical numbering step needs separate owner approval before it can run.', existing;
  END IF;
END $$;

-- One counter row per Solar Hijri year, shared by every party and every issuance path.
CREATE TABLE invoice_number_counter (
  solar_year INT PRIMARY KEY CHECK (solar_year BETWEEN 1300 AND 9999),
  last_value BIGINT NOT NULL CHECK (last_value >= 1)
);

-- The counter only grows: no decrease, no reset, no deletion, no change of year.
CREATE FUNCTION invoice_number_counter_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.solar_year IS DISTINCT FROM OLD.solar_year OR NEW.last_value <= OLD.last_value THEN
      RAISE EXCEPTION 'invoice_number_counter only increases (year %, % -> %)', OLD.solar_year, OLD.last_value, NEW.last_value;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invoice_number_counter rows cannot be removed';
END $$;

CREATE TRIGGER invoice_number_counter_update_trg
  BEFORE UPDATE ON invoice_number_counter
  FOR EACH ROW EXECUTE FUNCTION invoice_number_counter_guard();
CREATE TRIGGER invoice_number_counter_delete_trg
  BEFORE DELETE ON invoice_number_counter
  FOR EACH ROW EXECUTE FUNCTION invoice_number_counter_guard();
CREATE TRIGGER invoice_number_counter_truncate_trg
  BEFORE TRUNCATE ON invoice_number_counter
  FOR EACH STATEMENT EXECUTE FUNCTION invoice_number_counter_guard();

-- The table is empty (checked above, under the lock), so the columns are mandatory from the start.
-- The text is generated from the two parts with immutable functions only, so the three never disagree.
-- Six digits are a minimum width: beyond 999999 the number is written in full.
ALTER TABLE invoice
  ADD COLUMN number_year INT NOT NULL CHECK (number_year BETWEEN 1300 AND 9999),
  ADD COLUMN number_seq  BIGINT NOT NULL CHECK (number_seq >= 1),
  ADD COLUMN invoice_number TEXT GENERATED ALWAYS AS (
    'INV-' || number_year::text || '-' ||
    CASE WHEN number_seq < 1000000 THEN lpad(number_seq::text, 6, '0') ELSE number_seq::text END
  ) STORED,
  ADD CONSTRAINT invoice_number_parts_key UNIQUE (number_year, number_seq),
  ADD CONSTRAINT invoice_number_key UNIQUE (invoice_number);

-- A number must have been taken from the counter, and a committed number never changes.
CREATE FUNCTION invoice_number_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM invoice_number_counter c WHERE c.solar_year = NEW.number_year AND c.last_value >= NEW.number_seq) THEN
      RAISE EXCEPTION 'invoice number %-% was not taken from the counter', NEW.number_year, NEW.number_seq;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.number_year IS DISTINCT FROM OLD.number_year OR NEW.number_seq IS DISTINCT FROM OLD.number_seq THEN
    RAISE EXCEPTION 'the number of an issued invoice cannot change (%)', OLD.invoice_number;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER invoice_number_insert_trg
  BEFORE INSERT ON invoice
  FOR EACH ROW EXECUTE FUNCTION invoice_number_guard();
CREATE TRIGGER invoice_number_update_trg
  BEFORE UPDATE ON invoice
  FOR EACH ROW EXECUTE FUNCTION invoice_number_guard();
