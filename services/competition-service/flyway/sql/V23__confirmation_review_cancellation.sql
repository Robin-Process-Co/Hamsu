-- Review of a silent confirmation (Decisions D-323, D-353): the record of a case takes the
-- reviewer's cancellation. No stored row is changed.
--
-- A new step, `cancelled`, written with the reviewer's reason when a case is closed by hand. The
-- automatic close at the limit keeps its own step, `limit_passed`.
ALTER TABLE confirmation_review_step
  DROP CONSTRAINT confirmation_review_step_step_check,
  ADD CONSTRAINT confirmation_review_step_step_check
    CHECK (step IN ('opened', 'noted', 'extended', 'returned', 'limit_passed', 'window_restarted', 'cancelled'));

-- V21 named the two steps that carry a text. The reason of a cancellation is the third.
ALTER TABLE confirmation_review_step
  DROP CONSTRAINT confirmation_review_step_check,
  ADD CONSTRAINT confirmation_review_step_check
    CHECK ((step IN ('noted', 'extended', 'cancelled')) = (note IS NOT NULL));
