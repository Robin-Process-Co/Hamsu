-- Approving a version of the evidence policy for foreign persons and companies (Decision D-356). Forward-only and
-- additive: no version exists yet, and none is created here.
--
-- A version keeps who prepared, approved and ended it, when and why. It is in force from its approval until it is
-- retired. The Super Admin may approve a version that they prepared themselves while one person is enough for this
-- process; everybody else needs a second person.

ALTER TABLE approval_mode_change DROP CONSTRAINT approval_mode_change_process_check;
ALTER TABLE approval_mode_change ADD CONSTRAINT approval_mode_change_process_check
  CHECK (process IN ('company_approval', 'legal_text', 'evidence_policy'));

ALTER TABLE identity_policy_version
  ADD COLUMN change_note TEXT NULL,
  -- Prepared and approved by the same person.
  ADD COLUMN sole_approval BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN retired_by TEXT NULL,
  ADD COLUMN retired_at TIMESTAMPTZ NULL,
  ADD COLUMN retire_reason TEXT NULL;
ALTER TABLE identity_policy_version DROP CONSTRAINT identity_policy_approval_check;
ALTER TABLE identity_policy_version ADD CONSTRAINT identity_policy_approval_check CHECK (
  (status = 'draft' AND approved_by IS NULL AND approval_reference IS NULL AND approved_at IS NULL AND NOT sole_approval)
  OR (status <> 'draft' AND approved_by IS NOT NULL AND (approved_by = prepared_by) = sole_approval
    AND approval_reference IS NOT NULL AND approved_at IS NOT NULL));
ALTER TABLE identity_policy_version ADD CONSTRAINT identity_policy_retirement_check CHECK (
  CASE WHEN status = 'retired' THEN retired_by IS NOT NULL AND retired_at >= approved_at AND btrim(retire_reason) <> ''
    AND retired_at IS NOT NULL AND retire_reason IS NOT NULL
  ELSE num_nonnulls(retired_by, retired_at, retire_reason) = 0 END);

CREATE OR REPLACE FUNCTION identity_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'draft' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND (OLD.status, NEW.status) IN (('draft', 'approved'), ('approved', 'retired'))
    AND (NEW.policy_version, NEW.prepared_by, NEW.created_at) = (OLD.policy_version, OLD.prepared_by, OLD.created_at)
    AND NEW.change_note IS NOT DISTINCT FROM OLD.change_note
    AND (OLD.status = 'draft'
      OR (NEW.approved_by, NEW.approval_reference, NEW.approved_at, NEW.sole_approval)
        = (OLD.approved_by, OLD.approval_reference, OLD.approved_at, OLD.sole_approval))
  THEN
    IF OLD.status = 'draft' AND NEW.sole_approval AND COALESCE((SELECT approvers FROM approval_mode_change
        WHERE process = 'evidence_policy' ORDER BY approval_mode_change_id DESC LIMIT 1), 1) <> 1 THEN
      RAISE EXCEPTION 'an identity policy version is approved by a second person' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'an identity policy version only moves from draft to approved to retired' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER identity_policy_version_not_emptied BEFORE TRUNCATE ON identity_policy_version
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER identity_evidence_rule_not_emptied BEFORE TRUNCATE ON identity_evidence_rule
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
