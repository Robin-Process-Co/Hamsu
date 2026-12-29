-- The person who represents a company proves their own identity (Decision D-282, TD-041). Forward-only and additive.
-- Set when the live video of the person named by ceo_national_code is stored; that needs a mobile matched to the
-- same national code and a code confirmed on it. Cleared when the national code or the mobile changes.
-- It says that the evidence exists. Whether it is good enough is the reviewer's decision (D-119).
ALTER TABLE organization_operator ADD COLUMN ceo_identity_evidence_at TIMESTAMPTZ NULL;
