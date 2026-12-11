-- Align auth_challenge with data-models.md §2.1F for OTP lifecycle (§5.2).
-- Additive / non-destructive for existing rows.

ALTER TABLE auth_challenge
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open';

ALTER TABLE auth_challenge
  ADD COLUMN IF NOT EXISTS send_count INT NOT NULL DEFAULT 1;

ALTER TABLE auth_challenge
  ADD COLUMN IF NOT EXISTS restricted_until TIMESTAMPTZ;

UPDATE auth_challenge
SET status = 'consumed'
WHERE consumed_at IS NOT NULL
  AND status = 'open';

ALTER TABLE auth_challenge
  DROP CONSTRAINT IF EXISTS auth_challenge_status_check;

ALTER TABLE auth_challenge
  ADD CONSTRAINT auth_challenge_status_check
  CHECK (status IN ('open', 'consumed', 'expired', 'closed_max_attempts', 'superseded'));

CREATE INDEX IF NOT EXISTS auth_challenge_user_purpose_status_idx
  ON auth_challenge (user_account_id, purpose, status);

CREATE INDEX IF NOT EXISTS auth_challenge_reg_purpose_idx
  ON auth_challenge (registration_request_id, purpose);
