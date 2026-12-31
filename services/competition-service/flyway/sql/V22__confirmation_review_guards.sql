-- Review of a silent confirmation (Decision D-323): two additions to V21. No stored row is changed.

-- The record of a case could be emptied by TRUNCATE, which the row triggers of V21 do not see.
CREATE TRIGGER confirmation_review_no_truncate BEFORE TRUNCATE ON confirmation_review
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
CREATE TRIGGER confirmation_review_step_no_truncate BEFORE TRUNCATE ON confirmation_review_step
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();

-- A new step: the extended window was held while no code could be asked for, and started again.
ALTER TABLE confirmation_review_step
  DROP CONSTRAINT confirmation_review_step_step_check,
  ADD CONSTRAINT confirmation_review_step_step_check
    CHECK (step IN ('opened', 'noted', 'extended', 'returned', 'limit_passed', 'window_restarted'));
