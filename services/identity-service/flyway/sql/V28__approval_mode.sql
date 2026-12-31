-- One or two people for an approval (Decision D-352). Forward-only and additive.
--
-- The Super Admin decides it for each process. The newest row of a process is in force; without a row one person is
-- enough, and that person is the Super Admin. Every change stays with its reason.

CREATE TABLE approval_mode_change (
  approval_mode_change_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  process TEXT NOT NULL CHECK (process IN ('company_approval', 'legal_text')),
  approvers SMALLINT NOT NULL CHECK (approvers IN (1, 2)),
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  changed_by TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX approval_mode_change_newest ON approval_mode_change (process, approval_mode_change_id DESC);
CREATE TRIGGER approval_mode_change_permanent BEFORE UPDATE OR DELETE ON approval_mode_change
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER approval_mode_change_not_emptied BEFORE TRUNCATE ON approval_mode_change
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
