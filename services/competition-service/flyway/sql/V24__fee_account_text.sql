-- The text that tells a payer where the platform fee is paid (technical decision of MasterAgent,
-- 2027-01-01; the content is the Owner's).
--
-- One text is in force at a time: the row with the highest version number. Every entry is a new
-- row, so what a payer was shown at any time can be found again. A row without a body takes the
-- text away. `test_content` says that the body is invented test text and names no real account.
-- No content is part of this migration: the table starts empty and nothing is shown.
CREATE TABLE fee_account_text_version (
  version_no   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  body         TEXT NULL CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 2000),
  test_content BOOLEAN NOT NULL,
  entered_by   TEXT NOT NULL CHECK (char_length(entered_by) BETWEEN 1 AND 200),
  entered_at   TIMESTAMPTZ NOT NULL
);

-- Guards, in the manner of V11 and V13: they run with the caller's own rights.
CREATE FUNCTION fee_account_text_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a version of the fee account text cannot be changed or removed' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER fee_account_text_version_guard_trg BEFORE UPDATE OR DELETE ON fee_account_text_version
  FOR EACH ROW EXECUTE FUNCTION fee_account_text_version_guard();
CREATE TRIGGER fee_account_text_version_no_truncate BEFORE TRUNCATE ON fee_account_text_version
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
