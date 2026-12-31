-- Whether one person completed the approval alone (Decision D-352). Forward-only and additive.
-- NULL: recorded before this column, or an entry that the setting does not cover. Earlier rows are not filled in.
ALTER TABLE verification_decision_audit ADD COLUMN sole_approval BOOLEAN NULL;
