-- Texts of the standard reasons of a rejected payment receipt, as the Super Admin entered them in
-- the Admin panel (Owner: every text is editable in the panel; technical decision of MasterAgent,
-- 2027-01-01).
--
-- Overrides only: a reason without a row, or a language without a text, is shown with the text the
-- page itself carries. So no wording is part of this migration and the table starts empty.
-- The newest version of a reason is in force; earlier versions are kept and never change.
CREATE TABLE receipt_rejection_reason_text_version (
  version_no   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reason_code  TEXT NOT NULL CHECK (reason_code IN ('unreadable', 'wrong_invoice', 'amount_mismatch', 'payment_not_found', 'duplicate', 'other')),
  text_fa      TEXT NULL CHECK (text_fa IS NULL OR char_length(text_fa) BETWEEN 1 AND 500),
  text_en      TEXT NULL CHECK (text_en IS NULL OR char_length(text_en) BETWEEN 1 AND 500),
  entered_by   TEXT NOT NULL CHECK (char_length(entered_by) BETWEEN 1 AND 200),
  entered_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX receipt_rejection_reason_text_code_idx ON receipt_rejection_reason_text_version (reason_code, version_no DESC);

CREATE FUNCTION receipt_rejection_reason_text_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a version of a rejection reason text cannot be changed or removed' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER receipt_rejection_reason_text_guard_trg BEFORE UPDATE OR DELETE ON receipt_rejection_reason_text_version
  FOR EACH ROW EXECUTE FUNCTION receipt_rejection_reason_text_guard();
CREATE TRIGGER receipt_rejection_reason_text_no_truncate BEFORE TRUNCATE ON receipt_rejection_reason_text_version
  FOR EACH STATEMENT EXECUTE FUNCTION payment_record_no_truncate();
