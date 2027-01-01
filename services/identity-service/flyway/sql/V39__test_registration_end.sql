-- Stop control of registration on Test/Stage (Decision D-362). Forward-only, additive.
-- A row ends every test text that was published before it, so nobody registers there and no registration code is sent.
-- Publishing both test texts again opens it. An earlier release does not know this table and keeps registration open.

CREATE TABLE test_registration_end (
  test_registration_end_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ended_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  ended_by TEXT NOT NULL CHECK (length(ended_by) BETWEEN 1 AND 200),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500)
);

CREATE TRIGGER test_registration_end_permanent BEFORE UPDATE OR DELETE ON test_registration_end
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER test_registration_end_not_emptied BEFORE TRUNCATE ON test_registration_end
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
