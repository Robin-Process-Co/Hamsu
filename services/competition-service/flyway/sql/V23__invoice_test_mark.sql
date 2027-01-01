-- Test mark of an invoice (Decision D-362 item 4).
--
-- On the Iranian Test/Stage server invoices may be issued for listed test accounts only, and every
-- such invoice is a test: it says so wherever it is read. The mark is set when the invoice is
-- issued and never changes, so a test invoice cannot become a real one and a real one cannot be
-- turned into a test. Every invoice that exists before this migration is not a test invoice.
ALTER TABLE invoice ADD COLUMN synthetic_test BOOLEAN NOT NULL DEFAULT FALSE;

CREATE FUNCTION invoice_test_mark_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.synthetic_test IS DISTINCT FROM OLD.synthetic_test THEN
    RAISE EXCEPTION 'the test mark of an issued invoice cannot change (%)', OLD.invoice_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER invoice_test_mark_trg BEFORE UPDATE ON invoice
  FOR EACH ROW EXECUTE FUNCTION invoice_test_mark_guard();
