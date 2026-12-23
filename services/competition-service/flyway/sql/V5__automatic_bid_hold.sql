-- Decision D-152: an automatic submission obeys the same participation and compliance
-- requirements as a manual offer. While one of them is not met, the instruction stays active
-- and its checks keep their schedule, but they submit nothing. The reason is kept here so the
-- participant can be told; it is cleared by the first check that finds the requirements met.
ALTER TABLE automatic_bid_instruction
  ADD COLUMN hold_reason TEXT NULL
    CHECK (hold_reason IN ('compliance_incomplete', 'participation_not_allowed', 'eligibility_unverified')),
  ADD CONSTRAINT automatic_bid_hold_only_while_active CHECK (hold_reason IS NULL OR status = 'active');
